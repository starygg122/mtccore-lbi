-- ============================================================================
-- MTCCore LBI — FASE 1: Rutinitas MTC (Monitoring Suhu & Energi + Shift 15/23/07)
-- Idempoten & aman dijalankan berulang di Supabase SQL Editor.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Perluasan Tabel public.monitoring_items (18 Suhu + 30 Energi)
-- ----------------------------------------------------------------------------
ALTER TABLE public.monitoring_items
  ADD COLUMN IF NOT EXISTS tipe_input text NOT NULL DEFAULT 'angka',
  ADD COLUMN IF NOT EXISTS opsi text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS desimal integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS kumulatif boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS jenis_shift text NOT NULL DEFAULT 'sebagian',
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.monitoring_items'::regclass
      AND conname = 'monitoring_items_tipe_input_check'
  ) THEN
    ALTER TABLE public.monitoring_items
      ADD CONSTRAINT monitoring_items_tipe_input_check
      CHECK (tipe_input IN ('angka', 'dropdown', 'pilihan'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.monitoring_items'::regclass
      AND conname = 'monitoring_items_jenis_shift_check'
  ) THEN
    ALTER TABLE public.monitoring_items
      ADD CONSTRAINT monitoring_items_jenis_shift_check
      CHECK (jenis_shift IN ('sebagian', 'penuh'));
  END IF;
END $$;

-- Sinkronkan metadata item suhu & energi sesuai Master Excel (18 suhu + 4 energi rutin + 26 energi full)
UPDATE public.monitoring_items
SET tipe_input = 'angka',
    opsi = '',
    desimal = 1,
    kumulatif = false,
    jenis_shift = 'sebagian'
WHERE category = 'suhu';

UPDATE public.monitoring_items
SET tipe_input = 'dropdown',
    opsi = 'Merah,Kuning,Hijau,Biru',
    desimal = 0,
    kumulatif = false,
    jenis_shift = 'sebagian'
WHERE code IN ('LVL_TANKI', 'LVL_GT');

UPDATE public.monitoring_items
SET tipe_input = 'pilihan',
    opsi = '25,50,75,100',
    desimal = 0,
    kumulatif = false,
    jenis_shift = 'sebagian'
WHERE code = 'LVL_RO';

UPDATE public.monitoring_items
SET tipe_input = 'angka',
    opsi = '',
    desimal = 0,
    kumulatif = false,
    jenis_shift = 'sebagian'
WHERE code = 'PRESS_GAS';

UPDATE public.monitoring_items
SET tipe_input = 'angka',
    opsi = '',
    desimal = CASE WHEN code LIKE 'LBI1_%' OR code LIKE 'LBI2_%' THEN 2 ELSE 1 END,
    kumulatif = true,
    jenis_shift = 'penuh'
WHERE category = 'energi'
  AND code NOT IN ('LVL_TANKI', 'LVL_GT', 'LVL_RO', 'PRESS_GAS');

-- ----------------------------------------------------------------------------
-- 2. Perluasan Tabel public.shift_schedules (Preset Jam 15:00, 23:00, 07:00)
--    + Tabel public.shift_extend_overrides (Extend_Override)
-- ----------------------------------------------------------------------------
ALTER TABLE public.shift_schedules
  ADD COLUMN IF NOT EXISTS versi_jadwal integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

INSERT INTO public.shift_schedules (shift, label, start_time, end_time, deadline_time, edit_window_minutes, versi_jadwal, is_active)
VALUES
  (1, 'Shift 1 (Pagi)', '07:00', '15:00', '15:00', 15, 1, true),
  (2, 'Shift 2 (Sore)', '15:00', '23:00', '23:00', 15, 1, true),
  (3, 'Shift 3 (Malam + Energi)', '23:00', '07:00', '07:00', 15, 1, true)
ON CONFLICT (shift) DO UPDATE
SET start_time = EXCLUDED.start_time,
    end_time = EXCLUDED.end_time,
    deadline_time = EXCLUDED.deadline_time,
    edit_window_minutes = COALESCE(public.shift_schedules.edit_window_minutes, 15),
    updated_at = now()
WHERE (public.shift_schedules.shift = 1 AND public.shift_schedules.end_time IN ('15:30', '16:00'))
   OR (public.shift_schedules.shift = 2 AND public.shift_schedules.end_time IN ('23:30', '00:00'))
   OR (public.shift_schedules.shift = 3 AND public.shift_schedules.end_time IN ('07:30', '08:00'));

CREATE TABLE IF NOT EXISTS public.shift_extend_overrides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tanggal date NOT NULL,
  shift integer NOT NULL CHECK (shift BETWEEN 1 AND 9),
  extend_menit integer NOT NULL DEFAULT 15 CHECK (extend_menit BETWEEN 0 AND 240),
  alasan text NOT NULL DEFAULT '',
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_shift_extend_overrides_date_shift UNIQUE (tanggal, shift)
);

-- ----------------------------------------------------------------------------
-- 3. Perluasan Tabel public.monitoring_logs & public.monitoring_log_details
-- ----------------------------------------------------------------------------
ALTER TABLE public.monitoring_logs
  ADD COLUMN IF NOT EXISTS mode text NOT NULL DEFAULT 'Normal',
  ADD COLUMN IF NOT EXISTS batch_code text,
  ADD COLUMN IF NOT EXISTS versi_jadwal integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS is_revisi boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS alasan_koreksi text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS catatan text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS submitted_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL;

DO $$
DECLARE
  c_rec record;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.monitoring_logs'::regclass
      AND conname = 'monitoring_logs_mode_check'
  ) THEN
    ALTER TABLE public.monitoring_logs
      ADD CONSTRAINT monitoring_logs_mode_check
      CHECK (mode IN ('Normal', 'Test'));
  END IF;

  -- Lepas unique constraint lama pada (log_date, shift) agar mode 'Test' tidak bentrok dengan 'Normal'
  FOR c_rec IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.monitoring_logs'::regclass
      AND contype = 'u'
      AND pg_get_constraintdef(oid) ILIKE '%log_date%'
      AND pg_get_constraintdef(oid) ILIKE '%shift%'
  LOOP
    EXECUTE format('ALTER TABLE public.monitoring_logs DROP CONSTRAINT %I', c_rec.conname);
  END LOOP;
END $$;

DROP INDEX IF EXISTS public.uq_monitoring_logs_normal_slot;
CREATE UNIQUE INDEX IF NOT EXISTS uq_monitoring_logs_normal_slot
  ON public.monitoring_logs (log_date, shift)
  WHERE mode = 'Normal';

UPDATE public.monitoring_logs
SET batch_code = 'B' || to_char(submitted_at AT TIME ZONE 'Asia/Jakarta', 'YYYYMMDDHH24MISS') || '-' || substr(replace(id::text, '-', ''), 1, 4)
WHERE batch_code IS NULL;

ALTER TABLE public.monitoring_log_details
  ADD COLUMN IF NOT EXISTS value_text text,
  ADD COLUMN IF NOT EXISTS status_isian text NOT NULL DEFAULT 'Normal',
  ADD COLUMN IF NOT EXISTS catatan text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS photo_path text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.monitoring_log_details'::regclass
      AND conname = 'monitoring_log_details_status_isian_check'
  ) THEN
    ALTER TABLE public.monitoring_log_details
      ADD CONSTRAINT monitoring_log_details_status_isian_check
      CHECK (status_isian IN ('Normal', 'Waspada', 'Bahaya', 'OFF'));
  END IF;
END $$;

UPDATE public.monitoring_log_details
SET status_isian = CASE
  WHEN is_off THEN 'OFF'
  WHEN is_out_of_range THEN 'Bahaya'
  ELSE 'Normal'
END
WHERE status_isian = 'Normal'
  AND (is_off = true OR is_out_of_range = true);

-- ----------------------------------------------------------------------------
-- 4. Fondasi Tabel public.notifications & Kolom Auto-WO di public.work_orders
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text,
  target_audience jsonb NOT NULL DEFAULT '["super_admin","admin","teknisi"]'::jsonb,
  judul text NOT NULL,
  pesan text NOT NULL,
  tautan_modul text NOT NULL DEFAULT 'suhu_history',
  ref_id text NOT NULL DEFAULT '',
  tipe text NOT NULL DEFAULT 'info' CHECK (tipe IN ('info', 'waspada', 'kritis', 'sukses')),
  read_by jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notifications_created_at ON public.notifications (created_at DESC);

ALTER TABLE public.work_orders
  ALTER COLUMN asset_id DROP NOT NULL;

ALTER TABLE public.work_orders
  ADD COLUMN IF NOT EXISTS sumber text,
  ADD COLUMN IF NOT EXISTS lokasi_wo text DEFAULT '',
  ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_work_orders_sumber_active
  ON public.work_orders (sumber)
  WHERE sumber IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 5. SQL View Realtime Snapshot: public.v_latest_monitoring_snapshot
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
  mld.submitted_at AS latest_submitted_at
FROM public.monitoring_items mi
LEFT JOIN LATERAL (
  SELECT d.value, d.value_text, d.status_isian, d.photo_url, l.log_date, l.shift, l.submitted_by, l.submitted_at
  FROM public.monitoring_log_details d
  JOIN public.monitoring_logs l ON l.id = d.log_id
  WHERE d.item_id = mi.id
    AND l.mode = 'Normal'
    AND d.status_isian <> 'OFF'
  ORDER BY l.log_date DESC, l.shift DESC, l.submitted_at DESC
  LIMIT 1
) mld ON true
WHERE mi.is_active = true
ORDER BY mi.sort_order ASC;

GRANT SELECT ON public.v_latest_monitoring_snapshot TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. Fungsi RPC Atomik Fase 1 (SECURITY DEFINER)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_reorder_monitoring_items(
  p_ordered_ids uuid[]
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin yang dapat mengatur urutan titik monitoring.';
  END IF;

  IF p_ordered_ids IS NULL OR array_length(p_ordered_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'Daftar urutan item tidak boleh kosong.';
  END IF;

  UPDATE public.monitoring_items AS mi
  SET sort_order = ord.pos,
      updated_at = now()
  FROM unnest(p_ordered_ids) WITH ORDINALITY AS ord(item_id, pos)
  WHERE mi.id = ord.item_id;
END;
$$;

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

  SELECT shift, edit_window_minutes, versi_jadwal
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

  IF p_mode = 'Normal' THEN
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
    END IF;
  END IF;

  v_batch_code := 'B' || to_char(now() AT TIME ZONE 'Asia/Jakarta', 'YYYYMMDDHH24MISS') || '-' ||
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
      NULLIF(trim(COALESCE(v_elem ->> 'photo_url', '')), ''),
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

CREATE OR REPLACE FUNCTION public.rpc_create_wo_from_monitoring_alarm(
  p_log_detail_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user record;
  v_det record;
  v_sumber text;
  v_existing_wo text;
  v_asset_id uuid;
  v_next_seq integer;
  v_wo_num text;
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak.';
  END IF;

  SELECT id, full_name INTO v_user
  FROM public.users
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  SELECT
    d.id,
    d.value,
    d.status_isian,
    d.catatan,
    l.log_date,
    l.shift,
    l.batch_code,
    mi.code,
    mi.name,
    mi.group_name,
    mi.unit,
    mi.min_val,
    mi.max_val
  INTO v_det
  FROM public.monitoring_log_details d
  JOIN public.monitoring_logs l ON l.id = d.log_id
  JOIN public.monitoring_items mi ON mi.id = d.item_id
  WHERE d.id = p_log_detail_id;

  IF v_det.id IS NULL THEN
    RAISE EXCEPTION 'Detail monitoring tidak ditemukan.';
  END IF;

  v_sumber := 'Suhu:' || v_det.code;

  SELECT wo_number INTO v_existing_wo
  FROM public.work_orders
  WHERE sumber = v_sumber
    AND status NOT IN ('Done', 'Verified', 'Cancelled')
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_existing_wo IS NOT NULL THEN
    RETURN jsonb_build_object(
      'created', false,
      'wo_number', v_existing_wo,
      'message', format('Sudah ada Work Order aktif (%s) untuk titik %s.', v_existing_wo, v_det.name)
    );
  END IF;

  SELECT id INTO v_asset_id
  FROM public.master_assets
  WHERE upper(asset_code) = upper(v_det.code)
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
      'Alarm Suhu (%s): %s tercatat %s %s (Standar %s s/d %s %s). Batch %s Shift %s (%s). Catatan: %s',
      v_det.status_isian,
      v_det.name,
      COALESCE(v_det.value::text, '-'),
      v_det.unit,
      COALESCE(v_det.min_val::text, '-'),
      COALESCE(v_det.max_val::text, '-'),
      v_det.unit,
      COALESCE(v_det.batch_code, '-'),
      v_det.shift,
      v_det.log_date,
      COALESCE(NULLIF(v_det.catatan, ''), '-')
    ),
    '',
    'High',
    'Open',
    NULL,
    0,
    v_user.id,
    v_sumber,
    v_det.group_name
  );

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
    format('WO Alarm Suhu Dibuat: %s', v_wo_num),
    format('WO %s dibuat untuk titik %s (%s %s).', v_wo_num, v_det.name, COALESCE(v_det.value::text, '-'), v_det.unit),
    'wo_list',
    v_wo_num,
    'waspada',
    v_user.id
  );

  RETURN jsonb_build_object(
    'created', true,
    'wo_number', v_wo_num,
    'message', format('Work Order %s berhasil dibuat.', v_wo_num)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_reorder_monitoring_items(uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_submit_monitoring_batch(date, integer, text, boolean, text, text, boolean, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_create_wo_from_monitoring_alarm(uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 7. Kebijakan RLS & Trigger Audit Fase 1
--    Catatan Konfirmasi User: Atur Shift MTC boleh diatur oleh Admin & Super Admin
-- ----------------------------------------------------------------------------
ALTER TABLE public.shift_extend_overrides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

-- shift_schedules: SELECT authenticated active, WRITE admin & super_admin
DROP POLICY IF EXISTS "shift_schedules_write_super_admin" ON public.shift_schedules;
DROP POLICY IF EXISTS "shift_schedules_write_admin_or_super" ON public.shift_schedules;
CREATE POLICY "shift_schedules_write_admin_or_super"
  ON public.shift_schedules FOR ALL TO authenticated
  USING (public.is_admin_or_super())
  WITH CHECK (public.is_admin_or_super());

-- shift_extend_overrides: SELECT authenticated active, WRITE admin & super_admin
DROP POLICY IF EXISTS "shift_extend_overrides_select_auth" ON public.shift_extend_overrides;
DROP POLICY IF EXISTS "shift_extend_overrides_write_admin_or_super" ON public.shift_extend_overrides;
CREATE POLICY "shift_extend_overrides_select_auth"
  ON public.shift_extend_overrides FOR SELECT TO authenticated
  USING (public.is_authenticated_active());
CREATE POLICY "shift_extend_overrides_write_admin_or_super"
  ON public.shift_extend_overrides FOR ALL TO authenticated
  USING (public.is_admin_or_super())
  WITH CHECK (public.is_admin_or_super());

-- notifications: SELECT active users, INSERT ops, UPDATE/DELETE admin or via RPC
DROP POLICY IF EXISTS "notifications_select_auth" ON public.notifications;
DROP POLICY IF EXISTS "notifications_insert_ops" ON public.notifications;
DROP POLICY IF EXISTS "notifications_update_admin" ON public.notifications;
DROP POLICY IF EXISTS "notifications_delete_admin" ON public.notifications;
CREATE POLICY "notifications_select_auth"
  ON public.notifications FOR SELECT TO authenticated
  USING (public.is_authenticated_active());
CREATE POLICY "notifications_insert_ops"
  ON public.notifications FOR INSERT TO authenticated
  WITH CHECK (public.is_operational_role());
CREATE POLICY "notifications_update_admin"
  ON public.notifications FOR UPDATE TO authenticated
  USING (public.is_admin_or_super())
  WITH CHECK (public.is_admin_or_super());
CREATE POLICY "notifications_delete_admin"
  ON public.notifications FOR DELETE TO authenticated
  USING (public.is_admin_or_super());

-- Audit Triggers Fase 1
DROP TRIGGER IF EXISTS trg_audit_monitoring_items ON public.monitoring_items;
CREATE TRIGGER trg_audit_monitoring_items
  AFTER INSERT OR UPDATE OR DELETE ON public.monitoring_items
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_changes();

DROP TRIGGER IF EXISTS trg_audit_shift_schedules ON public.shift_schedules;
CREATE TRIGGER trg_audit_shift_schedules
  AFTER INSERT OR UPDATE OR DELETE ON public.shift_schedules
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_changes();

DROP TRIGGER IF EXISTS trg_audit_shift_extend_overrides ON public.shift_extend_overrides;
CREATE TRIGGER trg_audit_shift_extend_overrides
  AFTER INSERT OR UPDATE OR DELETE ON public.shift_extend_overrides
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_changes();

COMMIT;
