-- ============================================================================
-- MTCCore LBI — MASTER ARCHITECTURE MIGRATION:
-- Shift Session Engine, Device & Geofencing Lock, Access Logs, Smart PIC,
-- Draft Visibility, & Expanded Account Management (Admin + Super Admin)
-- Idempoten & aman dijalankan berulang di Supabase SQL Editor.
-- ============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 0. Ekspansi Role (`supervisor`, `direksi`) pada `public.users` & RBAC Helpers
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  c_name text;
BEGIN
  FOR c_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.users'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%role%'
  LOOP
    EXECUTE format('ALTER TABLE public.users DROP CONSTRAINT %I', c_name);
  END LOOP;

  ALTER TABLE public.users
    ADD CONSTRAINT users_role_check
    CHECK (
      role IN (
        'super_admin',
        'admin',
        'supervisor',
        'manager',
        'direksi',
        'teknisi',
        'operator',
        'koordinator',
        'head_dept',
        'plant_manager',
        'admin_produksi',
        'admin_wh',
        'admin_qc',
        'viewer'
      )
    );
END $$;

CREATE OR REPLACE FUNCTION public.is_operational_role()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.current_app_user_role() IN (
    'super_admin',
    'admin',
    'supervisor',
    'teknisi',
    'operator',
    'koordinator',
    'head_dept',
    'plant_manager',
    'admin_produksi',
    'admin_wh',
    'admin_qc'
  );
$$;

-- Izinkan Admin & Super Admin melihat semua user, namun Admin tidak dapat mengubah akun super_admin
DROP POLICY IF EXISTS "users_update_admin_non_super" ON public.users;
CREATE POLICY "users_update_admin_non_super"
  ON public.users FOR UPDATE TO authenticated
  USING (
    public.is_admin_or_super()
    AND (public.is_super_admin() OR role <> 'super_admin')
  )
  WITH CHECK (
    public.is_admin_or_super()
    AND (public.is_super_admin() OR role <> 'super_admin')
  );

-- Perbarui admin_create_user agar Admin & Super Admin dapat membuat user (Admin tidak boleh membuat super_admin)
CREATE OR REPLACE FUNCTION public.admin_create_user(
  p_username text,
  p_full_name text,
  p_role text,
  p_department text,
  p_password text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_clean_username text := lower(trim(p_username));
  v_email text := v_clean_username || '@mtccore.lbi';
  v_auth_id uuid := gen_random_uuid();
  v_user_id uuid;
  v_app_dept text := 'Global';
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat membuat user.';
  END IF;

  IF p_role = 'super_admin' AND NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin yang dapat membuat akun Super Admin.';
  END IF;

  IF p_role NOT IN (
    'super_admin', 'admin', 'supervisor', 'manager', 'direksi',
    'teknisi', 'operator', 'koordinator', 'head_dept', 'plant_manager',
    'admin_produksi', 'admin_wh', 'admin_qc', 'viewer'
  ) THEN
    RAISE EXCEPTION 'Role tidak valid: %', p_role;
  END IF;

  IF length(COALESCE(p_password, '')) < 6 THEN
    RAISE EXCEPTION 'Password minimal 6 karakter.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.users WHERE lower(username) = v_clean_username) THEN
    RAISE EXCEPTION 'Username % sudah terdaftar.', v_clean_username;
  END IF;

  IF trim(COALESCE(p_department, '')) IN ('Facility', 'Machine', 'Global') THEN
    v_app_dept := trim(p_department);
  END IF;

  INSERT INTO auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
    created_at, updated_at, confirmation_token, recovery_token,
    email_change_token_new, email_change
  ) VALUES (
    '00000000-0000-0000-0000-000000000000',
    v_auth_id, 'authenticated', 'authenticated', v_email,
    extensions.crypt(p_password, extensions.gen_salt('bf')),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('username', v_clean_username, 'full_name', trim(p_full_name)),
    now(), now(), '', '', '', ''
  );

  INSERT INTO auth.identities (
    id, user_id, identity_data, provider, provider_id,
    last_sign_in_at, created_at, updated_at
  ) VALUES (
    gen_random_uuid(), v_auth_id,
    jsonb_build_object('sub', v_auth_id::text, 'email', v_email),
    'email', v_auth_id::text, now(), now(), now()
  );

  INSERT INTO public.users (
    auth_user_id, username, full_name, role, department, approval_department, password, is_active
  ) VALUES (
    v_auth_id, v_clean_username, trim(p_full_name), p_role,
    COALESCE(NULLIF(trim(p_department), ''), 'Maintenance'),
    v_app_dept,
    'MANAGED_BY_SUPABASE_AUTH', true
  )
  RETURNING id INTO v_user_id;

  RETURN v_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_reset_user_password(
  p_user_id uuid,
  p_new_password text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_auth_id uuid;
  v_target_role text;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat mereset password.';
  END IF;

  IF length(COALESCE(p_new_password, '')) < 6 THEN
    RAISE EXCEPTION 'Password minimal 6 karakter.';
  END IF;

  SELECT auth_user_id, role INTO v_auth_id, v_target_role
  FROM public.users
  WHERE id = p_user_id;

  IF v_auth_id IS NULL THEN
    RAISE EXCEPTION 'Akun Auth untuk user ini tidak ditemukan.';
  END IF;

  IF v_target_role = 'super_admin' AND NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: Admin tidak dapat mereset password akun Super Admin.';
  END IF;

  UPDATE auth.users
  SET encrypted_password = extensions.crypt(p_new_password, extensions.gen_salt('bf')),
      updated_at = now()
  WHERE id = v_auth_id;

  UPDATE public.users
  SET failed_attempts = 0,
      locked_until = NULL
  WHERE id = p_user_id;
END;
$$;

-- Pastikan app_roles memuat supervisor & direksi
INSERT INTO public.app_roles (role_key, nama_role, deskripsi, default_menu_access)
VALUES
  ('supervisor', 'Supervisor MTC', 'Pengawasan lapangan & verifikasi shift tanpa lock perangkat', '{"dashboard":"L","wo_list":"LTE","act_logbook":"LTE","pm_schedule":"LTE","suhu_input":"LTE","lbi_layout":"L","notif_center":"LTE"}'::jsonb),
  ('direksi', 'Direksi', 'Pemantauan eksekutif KPI & laporan seluruh pabrik', '{"dashboard":"L","wo_list":"L","act_logbook":"L","pm_schedule":"L","suhu_input":"L","lbi_layout":"L","gdk_purchasing":"L","notif_center":"L"}'::jsonb)
ON CONFLICT (role_key) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 1. Tabel `public.shift_rules_config` (3 Zona Waktu: Kerja, Input, Extends, Max Slot)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.shift_rules_config (
  shift_code text PRIMARY KEY CHECK (shift_code IN ('SHIFT_1', 'SHIFT_2', 'SHIFT_3')),
  shift_name text NOT NULL,
  work_start time NOT NULL,
  work_end time NOT NULL,
  input_start time NOT NULL,
  input_end time NOT NULL,
  extend_minutes integer NOT NULL DEFAULT 0 CHECK (extend_minutes >= 0 AND extend_minutes <= 360),
  max_technician_slots integer NOT NULL DEFAULT 2 CHECK (max_technician_slots >= 1 AND max_technician_slots <= 20),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.shift_rules_config (
  shift_code, shift_name, work_start, work_end, input_start, input_end, extend_minutes, max_technician_slots
) VALUES
  ('SHIFT_1', 'Shift 1 (Pagi)',  '07:00:00', '15:30:00', '07:00:00', '15:30:00', 0, 3),
  ('SHIFT_2', 'Shift 2 (Sore)',  '15:00:00', '23:30:00', '15:00:00', '23:30:00', 0, 2),
  ('SHIFT_3', 'Shift 3 (Malam)', '23:00:00', '07:30:00', '23:00:00', '07:30:00', 0, 2)
ON CONFLICT (shift_code) DO NOTHING;

-- Sinkronisasi otomatis dari `shift_rules_config` ke `shift_schedules` legacy agar modul lama tetap sejalan
CREATE OR REPLACE FUNCTION public.fn_sync_shift_rules_to_legacy_schedules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_shift_no integer;
  v_in_start text;
  v_in_end text;
BEGIN
  v_shift_no := CASE NEW.shift_code
    WHEN 'SHIFT_1' THEN 1
    WHEN 'SHIFT_2' THEN 2
    WHEN 'SHIFT_3' THEN 3
    ELSE 1
  END;

  v_in_start := to_char(NEW.input_start, 'HH24:MI');
  v_in_end := to_char(NEW.input_end, 'HH24:MI');

  UPDATE public.shift_schedules
  SET label = NEW.shift_name,
      start_time = NEW.work_start,
      end_time = NEW.input_end,
      edit_window_minutes = GREATEST(0, LEAST(240, NEW.extend_minutes)),
      module_windows = jsonb_build_object(
        'wo', jsonb_build_object('enabled', COALESCE((module_windows -> 'wo' ->> 'enabled')::boolean, true), 'fill_start', v_in_start, 'fill_end', v_in_end),
        'activity', jsonb_build_object('enabled', COALESCE((module_windows -> 'activity' ->> 'enabled')::boolean, true), 'fill_start', v_in_start, 'fill_end', v_in_end),
        'pm', jsonb_build_object('enabled', COALESCE((module_windows -> 'pm' ->> 'enabled')::boolean, true), 'fill_start', v_in_start, 'fill_end', v_in_end),
        'suhu', jsonb_build_object('enabled', COALESCE((module_windows -> 'suhu' ->> 'enabled')::boolean, true), 'fill_start', v_in_start, 'fill_end', v_in_end)
      ),
      updated_at = now()
  WHERE shift = v_shift_no;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_shift_rules_to_legacy ON public.shift_rules_config;
CREATE TRIGGER trg_sync_shift_rules_to_legacy
  AFTER INSERT OR UPDATE ON public.shift_rules_config
  FOR EACH ROW EXECUTE FUNCTION public.fn_sync_shift_rules_to_legacy_schedules();

-- ----------------------------------------------------------------------------
-- 2. Tabel `public.shift_active_sessions` (Sinkronisasi Tim Teknisi Berjaga)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.shift_active_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operational_date date NOT NULL,
  shift_code text NOT NULL REFERENCES public.shift_rules_config(shift_code) ON DELETE RESTRICT,
  technician_ids uuid[] NOT NULL CHECK (array_length(technician_ids, 1) >= 1),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_shift_active_sessions_date_code UNIQUE (operational_date, shift_code)
);

CREATE INDEX IF NOT EXISTS idx_shift_active_sessions_lookup
  ON public.shift_active_sessions (operational_date DESC, shift_code);

-- ----------------------------------------------------------------------------
-- 3. Tabel `public.registered_devices` & `public.user_allowed_devices`
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.registered_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_token text NOT NULL UNIQUE,
  device_label text,
  user_agent text,
  last_ip text,
  last_gps jsonb,
  requested_by_email text,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED')),
  approved_at timestamptz,
  approved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  rejected_at timestamptz,
  suspended_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_registered_devices_status ON public.registered_devices (status, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.user_allowed_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  device_id uuid NOT NULL REFERENCES public.registered_devices(id) ON DELETE CASCADE,
  assigned_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_user_allowed_devices_user_device UNIQUE (user_id, device_id)
);

CREATE INDEX IF NOT EXISTS idx_user_allowed_devices_user ON public.user_allowed_devices (user_id);
CREATE INDEX IF NOT EXISTS idx_user_allowed_devices_device ON public.user_allowed_devices (device_id);

-- ----------------------------------------------------------------------------
-- 4. Tabel `public.device_access_logs` & `public.factory_security_config`
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.device_access_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_token text NOT NULL,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  user_email text,
  user_role text,
  ip_address text,
  gps_coords jsonb,
  user_agent text,
  access_status text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_device_access_logs_created ON public.device_access_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_device_access_logs_token ON public.device_access_logs (device_token, created_at DESC);

CREATE TABLE IF NOT EXISTS public.factory_security_config (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  enforce_device_lock boolean NOT NULL DEFAULT true,
  enforce_ip_whitelist boolean NOT NULL DEFAULT true,
  enforce_geofencing boolean NOT NULL DEFAULT true,
  allowed_public_ips text[] NOT NULL DEFAULT '{}',
  geofence_zones jsonb NOT NULL DEFAULT '[{"id":"lbi-1","name":"Pabrik LBI 1","lat":-6.200000,"lng":106.800000,"radius_meters":150},{"id":"lbi-2","name":"Pabrik LBI 2 (Mandu & Seaweed)","lat":-6.205000,"lng":106.805000,"radius_meters":150}]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.factory_security_config (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 5. RPC Waktu Server WIB Absolut `public.get_server_wib_time()`
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_server_wib_time()
RETURNS timestamp
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT (NOW() AT TIME ZONE 'Asia/Jakarta')::timestamp;
$$;

GRANT EXECUTE ON FUNCTION public.get_server_wib_time() TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. Ekspansi Kolom Operasional (`operational_date`, `shift_code`, `status`, PIC, Draft)
-- ----------------------------------------------------------------------------
-- 6A. monitoring_logs
ALTER TABLE public.monitoring_logs
  ADD COLUMN IF NOT EXISTS operational_date date,
  ADD COLUMN IF NOT EXISTS shift_code text,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'SUBMITTED',
  ADD COLUMN IF NOT EXISTS pic_suhu_id uuid REFERENCES public.technicians(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS pic_suhu_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS pic_energi_id uuid REFERENCES public.technicians(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS pic_energi_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS draft_payload jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.monitoring_logs'::regclass
      AND conname = 'monitoring_logs_status_check'
  ) THEN
    ALTER TABLE public.monitoring_logs
      ADD CONSTRAINT monitoring_logs_status_check
      CHECK (status IN ('DRAFT', 'SUBMITTED'));
  END IF;
END $$;

UPDATE public.monitoring_logs
SET operational_date = COALESCE(operational_date, log_date),
    shift_code = COALESCE(shift_code, 'SHIFT_' || LEAST(3, GREATEST(1, shift)))
WHERE operational_date IS NULL OR shift_code IS NULL;

-- 6B. activity_logs
ALTER TABLE public.activity_logs
  ADD COLUMN IF NOT EXISTS operational_date date,
  ADD COLUMN IF NOT EXISTS shift_code text,
  ADD COLUMN IF NOT EXISTS pic_technician_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS draft_payload jsonb;

DO $$
DECLARE
  c_name text;
BEGIN
  FOR c_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.activity_logs'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%status%'
      AND conname NOT IN ('activity_logs_completion_status_check', 'activity_logs_approval_status_check', 'activity_logs_temporary_sub_status_check')
  LOOP
    EXECUTE format('ALTER TABLE public.activity_logs DROP CONSTRAINT %I', c_name);
  END LOOP;

  ALTER TABLE public.activity_logs
    ADD CONSTRAINT activity_logs_status_check
    CHECK (status IN ('Open', 'In Progress', 'Selesai', 'Pending', 'DRAFT', 'SUBMITTED'));
END $$;

UPDATE public.activity_logs
SET operational_date = COALESCE(operational_date, tanggal),
    shift_code = COALESCE(shift_code, 'SHIFT_' || LEAST(3, GREATEST(1, shift)))
WHERE operational_date IS NULL OR shift_code IS NULL;

-- 6C. pm_histories
ALTER TABLE public.pm_histories
  ADD COLUMN IF NOT EXISTS operational_date date,
  ADD COLUMN IF NOT EXISTS shift_code text,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'SUBMITTED',
  ADD COLUMN IF NOT EXISTS pic_technician_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS draft_payload jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.pm_histories'::regclass
      AND conname = 'pm_histories_status_check'
  ) THEN
    ALTER TABLE public.pm_histories
      ADD CONSTRAINT pm_histories_status_check
      CHECK (status IN ('DRAFT', 'SUBMITTED'));
  END IF;
END $$;

UPDATE public.pm_histories
SET operational_date = COALESCE(operational_date, tanggal),
    shift_code = COALESCE(shift_code, 'SHIFT_' || LEAST(3, GREATEST(1, COALESCE(shift, 1))))
WHERE operational_date IS NULL OR shift_code IS NULL;

-- 6D. work_orders
ALTER TABLE public.work_orders
  ADD COLUMN IF NOT EXISTS operational_date date,
  ADD COLUMN IF NOT EXISTS shift_code text,
  ADD COLUMN IF NOT EXISTS pic_technician_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS draft_payload jsonb;

DO $$
DECLARE
  c_name text;
BEGIN
  FOR c_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.work_orders'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%status%'
      AND conname NOT IN ('work_orders_qc_status_check', 'work_orders_user_status_check')
  LOOP
    EXECUTE format('ALTER TABLE public.work_orders DROP CONSTRAINT %I', c_name);
  END LOOP;

  ALTER TABLE public.work_orders
    ADD CONSTRAINT work_orders_status_check
    CHECK (status IN (
      'Approval',
      'Open',
      'In Progress',
      'Waiting Part',
      'Kurang TTD',
      'Done',
      'Verified',
      'Cancelled',
      'DRAFT',
      'SUBMITTED'
    ));
END $$;

UPDATE public.work_orders
SET operational_date = COALESCE(operational_date, (created_at AT TIME ZONE 'Asia/Jakarta')::date)
WHERE operational_date IS NULL;

CREATE INDEX IF NOT EXISTS idx_monitoring_logs_op_shift_status ON public.monitoring_logs (operational_date DESC, shift_code, status);
CREATE INDEX IF NOT EXISTS idx_activity_logs_op_shift_status ON public.activity_logs (operational_date DESC, shift_code, status);
CREATE INDEX IF NOT EXISTS idx_pm_histories_op_shift_status ON public.pm_histories (operational_date DESC, shift_code, status);
CREATE INDEX IF NOT EXISTS idx_work_orders_op_shift_status ON public.work_orders (operational_date DESC, shift_code, status);

-- ----------------------------------------------------------------------------
-- 7. Perbarui `rpc_submit_monitoring_batch` agar mendukung transisi DRAFT -> SUBMITTED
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
  v_is_resuming_draft boolean := false;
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
    SELECT id, submitted_at, batch_code, status
    INTO v_existing
    FROM public.monitoring_logs
    WHERE log_date = p_log_date
      AND shift = p_shift
      AND mode = 'Normal'
    FOR UPDATE;

    v_is_resuming_draft := (v_existing.id IS NOT NULL AND v_existing.status = 'DRAFT');

    IF NOT public.is_admin_or_super() AND NOT v_is_resuming_draft THEN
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

    IF v_existing.id IS NOT NULL AND NOT v_is_resuming_draft THEN
      v_diff_min := EXTRACT(EPOCH FROM (now() - v_existing.submitted_at)) / 60.0;
      IF NOT public.is_admin_or_super() THEN
        IF v_diff_min > v_allowed_min THEN
          RAISE EXCEPTION 'Batas waktu edit (% menit) sudah habis. Hubungi Admin/Super Admin untuk revisi atau extend waktu.', v_allowed_min;
        END IF;
      ELSIF v_diff_min > v_allowed_min AND length(trim(COALESCE(p_alasan_koreksi, ''))) < 5 THEN
        RAISE EXCEPTION 'Alasan koreksi wajib diisi minimal 5 karakter saat melakukan revisi di luar batas waktu edit.';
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
    UPDATE public.monitoring_logs
    SET submitted_by = v_user.full_name,
        submitted_by_user_id = v_user.id,
        submitted_at = now(),
        batch_code = v_batch_code,
        versi_jadwal = COALESCE(v_sched.versi_jadwal, 1),
        is_revisi = CASE WHEN v_is_resuming_draft THEN false ELSE true END,
        alasan_koreksi = COALESCE(NULLIF(trim(p_alasan_koreksi), ''), alasan_koreksi, 'Pembaruan dalam jendela edit'),
        catatan = trim(COALESCE(p_catatan, '')),
        source_type = 'Input Monitoring Web',
        status = 'SUBMITTED',
        draft_payload = NULL,
        operational_date = COALESCE(operational_date, p_log_date),
        shift_code = COALESCE(shift_code, 'SHIFT_' || LEAST(3, GREATEST(1, p_shift)))
    WHERE id = v_existing.id
    RETURNING id INTO v_log_id;

    DELETE FROM public.monitoring_log_details WHERE log_id = v_log_id;
  ELSE
    INSERT INTO public.monitoring_logs (
      log_date,
      shift,
      operational_date,
      shift_code,
      status,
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
      p_log_date,
      'SHIFT_' || LEAST(3, GREATEST(1, p_shift)),
      'SUBMITTED',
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
            AND l.status = 'SUBMITTED'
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
            sumber,
            problem_description,
            action_taken,
            priority,
            status,
            requested_by,
            operational_date,
            shift_code
          ) VALUES (
            v_wo_num,
            v_asset_id,
            v_sumber,
            format('[Auto-WO Monitoring] %s di %s bernilai %s %s (batas %s..%s %s). Catatan: %s',
              v_item.name,
              v_item.group_name,
              COALESCE(v_val_num::text, v_val_text, '-'),
              v_item.unit,
              COALESCE(v_item.min_val::text, '-'),
              COALESCE(v_item.max_val::text, '-'),
              v_item.unit,
              NULLIF(trim(COALESCE(v_elem ->> 'catatan', '')), '')
            ),
            '',
            'High',
            'Approval',
            v_user.id,
            p_log_date,
            'SHIFT_' || LEAST(3, GREATEST(1, p_shift))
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
      format('Alarm Suhu/Energi Shift %s (%s titik Bahaya)', p_shift, v_bahaya_count),
      format('Batch %s oleh %s: %s', v_batch_code, v_user.full_name, array_to_string(v_bahaya_labels, ', ')),
      'suhu_history',
      v_batch_code,
      'kritis',
      v_user.id
    );
  END IF;

  INSERT INTO public.audit_logs (
    user_id, username, aksi, modul, table_name, record_id, detail, new_data
  ) VALUES (
    v_user.id,
    v_user.username,
    CASE WHEN v_existing.id IS NOT NULL THEN 'UPDATE' ELSE 'INSERT' END,
    'monitoring_suhu',
    'monitoring_logs',
    v_log_id::text,
    format('Simpan monitoring %s (%s Shift %s) mode %s', v_batch_code, p_log_date, p_shift, p_mode),
    jsonb_build_object(
      'batch_code', v_batch_code,
      'log_date', p_log_date,
      'shift', p_shift,
      'mode', p_mode,
      'bahaya', v_bahaya_count,
      'waspada', v_waspada_count,
      'wo_created', v_wo_created
    )
  );

  RETURN jsonb_build_object(
    'log_id', v_log_id,
    'batch_code', v_batch_code,
    'bahaya_count', v_bahaya_count,
    'waspada_count', v_waspada_count,
    'wo_created', v_wo_created
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 8. RPC Keamanan Perangkat, Assignment Akun, Sesi Tim Shift, Draft, & PIC Metadata
-- ----------------------------------------------------------------------------

-- 8A. Request Pendaftaran Perangkat oleh Teknisi (Anti Self-Approve)
CREATE OR REPLACE FUNCTION public.rpc_request_device_registration(
  p_device_token text,
  p_user_agent text DEFAULT '',
  p_last_ip text DEFAULT '',
  p_last_gps jsonb DEFAULT NULL
)
RETURNS public.registered_devices
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean_token text := trim(COALESCE(p_device_token, ''));
  v_email text := COALESCE(auth.jwt() ->> 'email', '');
  v_existing public.registered_devices;
  v_result public.registered_devices;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_authenticated_active() THEN
    RAISE EXCEPTION 'Autentikasi tidak valid.';
  END IF;

  IF length(v_clean_token) < 8 THEN
    RAISE EXCEPTION 'Token perangkat tidak valid.';
  END IF;

  SELECT * INTO v_existing
  FROM public.registered_devices
  WHERE device_token = v_clean_token
  FOR UPDATE;

  IF v_existing.id IS NULL THEN
    INSERT INTO public.registered_devices (
      device_token, user_agent, last_ip, last_gps, requested_by_email, status
    ) VALUES (
      v_clean_token,
      NULLIF(trim(p_user_agent), ''),
      NULLIF(trim(p_last_ip), ''),
      p_last_gps,
      NULLIF(trim(v_email), ''),
      'PENDING'
    )
    RETURNING * INTO v_result;
  ELSIF v_existing.status IN ('REJECTED', 'PENDING') THEN
    UPDATE public.registered_devices
    SET status = 'PENDING',
        user_agent = COALESCE(NULLIF(trim(p_user_agent), ''), user_agent),
        last_ip = COALESCE(NULLIF(trim(p_last_ip), ''), last_ip),
        last_gps = COALESCE(p_last_gps, last_gps),
        requested_by_email = COALESCE(NULLIF(trim(v_email), ''), requested_by_email),
        rejected_at = NULL,
        updated_at = now()
    WHERE id = v_existing.id
    RETURNING * INTO v_result;
  ELSE
    -- APPROVED atau SUSPENDED tidak boleh di-reset dari endpoint teknisi; cukup kembalikan state saat ini
    v_result := v_existing;
  END IF;

  INSERT INTO public.device_access_logs (
    device_token, user_id, user_email, user_role, ip_address, gps_coords, user_agent, access_status
  ) VALUES (
    v_clean_token,
    auth.uid(),
    NULLIF(trim(v_email), ''),
    public.current_app_user_role(),
    NULLIF(trim(p_last_ip), ''),
    p_last_gps,
    NULLIF(trim(p_user_agent), ''),
    'DEVICE_REQUEST_PENDING'
  );

  RETURN v_result;
END;
$$;

-- 8B. Super Admin Update Status & Label Perangkat
CREATE OR REPLACE FUNCTION public.rpc_super_admin_update_device(
  p_device_id uuid,
  p_status text,
  p_device_label text DEFAULT NULL
)
RETURNS public.registered_devices
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor record;
  v_cur public.registered_devices;
  v_res public.registered_devices;
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin yang dapat mengelola status perangkat.';
  END IF;

  IF p_status NOT IN ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED') THEN
    RAISE EXCEPTION 'Status perangkat tidak valid: %', p_status;
  END IF;

  SELECT id, username INTO v_actor
  FROM public.users
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  SELECT * INTO v_cur
  FROM public.registered_devices
  WHERE id = p_device_id
  FOR UPDATE;

  IF v_cur.id IS NULL THEN
    RAISE EXCEPTION 'Perangkat tidak ditemukan.';
  END IF;

  UPDATE public.registered_devices
  SET status = p_status,
      device_label = CASE
        WHEN p_device_label IS NOT NULL THEN NULLIF(trim(p_device_label), '')
        ELSE device_label
      END,
      approved_at = CASE WHEN p_status = 'APPROVED' THEN COALESCE(approved_at, now()) ELSE approved_at END,
      approved_by = CASE WHEN p_status = 'APPROVED' THEN auth.uid() ELSE approved_by END,
      rejected_at = CASE WHEN p_status = 'REJECTED' THEN now() ELSE CASE WHEN p_status = 'APPROVED' THEN NULL ELSE rejected_at END END,
      suspended_at = CASE WHEN p_status = 'SUSPENDED' THEN now() ELSE CASE WHEN p_status = 'APPROVED' THEN NULL ELSE suspended_at END END,
      updated_at = now()
  WHERE id = p_device_id
  RETURNING * INTO v_res;

  INSERT INTO public.audit_logs (
    user_id, username, aksi, modul, table_name, record_id, detail, old_data, new_data
  ) VALUES (
    v_actor.id,
    COALESCE(v_actor.username, 'super_admin'),
    'UPDATE',
    'device_security',
    'registered_devices',
    p_device_id::text,
    format('Ubah status perangkat %s (%s -> %s)', COALESCE(v_res.device_label, v_res.device_token), v_cur.status, p_status),
    jsonb_build_object('status', v_cur.status, 'device_label', v_cur.device_label),
    jsonb_build_object('status', v_res.status, 'device_label', v_res.device_label)
  );

  RETURN v_res;
END;
$$;

-- 8C. Super Admin Assign Perangkat ke Akun Spesifik (`user_allowed_devices`)
CREATE OR REPLACE FUNCTION public.rpc_super_admin_set_user_devices(
  p_user_id uuid, -- auth.users.id
  p_device_ids uuid[] DEFAULT '{}'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor record;
  v_dev_id uuid;
  v_inserted integer := 0;
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin yang dapat menetapkan perangkat akun.';
  END IF;

  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'ID auth user tidak valid.';
  END IF;

  SELECT id, username INTO v_actor
  FROM public.users
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  DELETE FROM public.user_allowed_devices
  WHERE user_id = p_user_id;

  IF p_device_ids IS NOT NULL AND array_length(p_device_ids, 1) > 0 THEN
    FOREACH v_dev_id IN ARRAY p_device_ids
    LOOP
      IF EXISTS (SELECT 1 FROM public.registered_devices WHERE id = v_dev_id AND status = 'APPROVED') THEN
        INSERT INTO public.user_allowed_devices (user_id, device_id, assigned_by)
        VALUES (p_user_id, v_dev_id, auth.uid())
        ON CONFLICT (user_id, device_id) DO NOTHING;
        v_inserted := v_inserted + 1;
      END IF;
    END LOOP;
  END IF;

  INSERT INTO public.audit_logs (
    user_id, username, aksi, modul, table_name, record_id, detail, new_data
  ) VALUES (
    v_actor.id,
    COALESCE(v_actor.username, 'super_admin'),
    'UPDATE',
    'device_security',
    'user_allowed_devices',
    p_user_id::text,
    format('Update assignment %s perangkat untuk auth user %s', v_inserted, p_user_id::text),
    jsonb_build_object('user_id', p_user_id, 'device_ids', COALESCE(p_device_ids, '{}'))
  );

  RETURN jsonb_build_object('user_id', p_user_id, 'assigned_count', v_inserted);
END;
$$;

-- 8D. Catat Log Akses Perangkat
CREATE OR REPLACE FUNCTION public.rpc_log_device_access(
  p_device_token text,
  p_ip_address text DEFAULT '',
  p_gps_coords jsonb DEFAULT NULL,
  p_user_agent text DEFAULT '',
  p_access_status text DEFAULT 'ALLOWED'
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid;
  v_email text := COALESCE(auth.jwt() ->> 'email', '');
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Autentikasi diperlukan.';
  END IF;

  INSERT INTO public.device_access_logs (
    device_token, user_id, user_email, user_role, ip_address, gps_coords, user_agent, access_status
  ) VALUES (
    COALESCE(NULLIF(trim(p_device_token), ''), 'UNKNOWN'),
    auth.uid(),
    NULLIF(trim(v_email), ''),
    public.current_app_user_role(),
    NULLIF(trim(p_ip_address), ''),
    p_gps_coords,
    NULLIF(trim(p_user_agent), ''),
    COALESCE(NULLIF(trim(p_access_status), ''), 'INFO')
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

-- 8E. Upsert Sesi Tim Teknisi Berjaga (`shift_active_sessions`)
CREATE OR REPLACE FUNCTION public.rpc_upsert_shift_active_session(
  p_operational_date date,
  p_shift_code text,
  p_technician_ids uuid[]
)
RETURNS public.shift_active_sessions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rule public.shift_rules_config;
  v_count integer;
  v_valid_count integer;
  v_res public.shift_active_sessions;
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak untuk menetapkan tim shift.';
  END IF;

  SELECT * INTO v_rule
  FROM public.shift_rules_config
  WHERE shift_code = p_shift_code;

  IF v_rule.shift_code IS NULL THEN
    RAISE EXCEPTION 'Kode shift tidak valid: %', p_shift_code;
  END IF;

  v_count := COALESCE(array_length(p_technician_ids, 1), 0);
  IF v_count < 1 THEN
    RAISE EXCEPTION 'Wajib memilih minimal 1 teknisi berjaga.';
  END IF;

  IF v_count > v_rule.max_technician_slots AND NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Jumlah teknisi (%) melebihi batas maksimal % slot untuk %.',
      v_count, v_rule.max_technician_slots, v_rule.shift_name;
  END IF;

  SELECT count(*) INTO v_valid_count
  FROM public.technicians
  WHERE id = ANY(p_technician_ids)
    AND is_active = true;

  IF v_valid_count < 1 THEN
    RAISE EXCEPTION 'Teknisi yang dipilih tidak valid atau sudah nonaktif.';
  END IF;

  INSERT INTO public.shift_active_sessions (
    operational_date, shift_code, technician_ids, created_by, updated_at
  ) VALUES (
    p_operational_date, p_shift_code, p_technician_ids, auth.uid(), now()
  )
  ON CONFLICT (operational_date, shift_code) DO UPDATE
  SET technician_ids = EXCLUDED.technician_ids,
      updated_at = now()
  RETURNING * INTO v_res;

  RETURN v_res;
END;
$$;

-- 8F. Attach Metadata Operational Date, Shift Code, dan PIC ke Baris Operasional
CREATE OR REPLACE FUNCTION public.rpc_attach_shift_pic_metadata(
  p_table_name text,
  p_record_id uuid,
  p_operational_date date DEFAULT NULL,
  p_shift_code text DEFAULT NULL,
  p_pic_technician_ids uuid[] DEFAULT NULL,
  p_pic_suhu_id uuid DEFAULT NULL,
  p_pic_suhu_name text DEFAULT NULL,
  p_pic_energi_id uuid DEFAULT NULL,
  p_pic_energi_name text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak.';
  END IF;

  IF p_table_name = 'monitoring_logs' THEN
    UPDATE public.monitoring_logs
    SET operational_date = COALESCE(p_operational_date, operational_date, log_date),
        shift_code = COALESCE(p_shift_code, shift_code),
        pic_suhu_id = COALESCE(p_pic_suhu_id, pic_suhu_id),
        pic_suhu_name = COALESCE(NULLIF(trim(COALESCE(p_pic_suhu_name, '')), ''), pic_suhu_name),
        pic_energi_id = COALESCE(p_pic_energi_id, pic_energi_id),
        pic_energi_name = COALESCE(NULLIF(trim(COALESCE(p_pic_energi_name, '')), ''), pic_energi_name)
    WHERE id = p_record_id;
  ELSIF p_table_name = 'activity_logs' THEN
    UPDATE public.activity_logs
    SET operational_date = COALESCE(p_operational_date, operational_date, tanggal),
        shift_code = COALESCE(p_shift_code, shift_code),
        pic_technician_ids = COALESCE(p_pic_technician_ids, pic_technician_ids)
    WHERE id = p_record_id;
  ELSIF p_table_name = 'pm_histories' THEN
    UPDATE public.pm_histories
    SET operational_date = COALESCE(p_operational_date, operational_date, tanggal),
        shift_code = COALESCE(p_shift_code, shift_code),
        pic_technician_ids = COALESCE(p_pic_technician_ids, pic_technician_ids)
    WHERE id = p_record_id;
  ELSIF p_table_name = 'work_orders' THEN
    UPDATE public.work_orders
    SET operational_date = COALESCE(p_operational_date, operational_date),
        shift_code = COALESCE(p_shift_code, shift_code),
        pic_technician_ids = COALESCE(p_pic_technician_ids, pic_technician_ids)
    WHERE id = p_record_id;
  END IF;
END;
$$;

-- 8G. Simpan Draft Monitoring Suhu & Energi (Auto-Draft Cutoff / Simpan Sementara)
CREATE OR REPLACE FUNCTION public.rpc_save_monitoring_draft(
  p_log_date date,
  p_shift integer,
  p_shift_code text,
  p_pic_suhu_id uuid DEFAULT NULL,
  p_pic_suhu_name text DEFAULT '',
  p_pic_energi_id uuid DEFAULT NULL,
  p_pic_energi_name text DEFAULT '',
  p_draft_payload jsonb DEFAULT '{}'::jsonb,
  p_catatan text DEFAULT ''
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user record;
  v_existing record;
  v_log_id uuid;
  v_batch_code text;
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak untuk menyimpan draft monitoring.';
  END IF;

  SELECT id, full_name INTO v_user
  FROM public.users
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  SELECT id, status INTO v_existing
  FROM public.monitoring_logs
  WHERE log_date = p_log_date
    AND shift = p_shift
    AND mode = 'Normal'
  FOR UPDATE;

  IF v_existing.id IS NOT NULL THEN
    -- Jangan menimpa data yang sudah SUBMITTED
    IF v_existing.status = 'SUBMITTED' THEN
      RETURN v_existing.id;
    END IF;

    UPDATE public.monitoring_logs
    SET operational_date = p_log_date,
        shift_code = p_shift_code,
        status = 'DRAFT',
        pic_suhu_id = COALESCE(p_pic_suhu_id, pic_suhu_id),
        pic_suhu_name = COALESCE(NULLIF(trim(COALESCE(p_pic_suhu_name, '')), ''), pic_suhu_name),
        pic_energi_id = COALESCE(p_pic_energi_id, pic_energi_id),
        pic_energi_name = COALESCE(NULLIF(trim(COALESCE(p_pic_energi_name, '')), ''), pic_energi_name),
        draft_payload = COALESCE(p_draft_payload, '{}'::jsonb),
        catatan = COALESCE(NULLIF(trim(COALESCE(p_catatan, '')), ''), catatan),
        submitted_by = COALESCE(v_user.full_name, submitted_by),
        submitted_by_user_id = COALESCE(v_user.id, submitted_by_user_id),
        submitted_at = now()
    WHERE id = v_existing.id
    RETURNING id INTO v_log_id;
    RETURN v_log_id;
  END IF;

  v_batch_code := 'DRF-' || to_char(now() AT TIME ZONE 'Asia/Jakarta', 'YYYYMMDDHH24MISS');

  INSERT INTO public.monitoring_logs (
    log_date, shift, operational_date, shift_code, status,
    submitted_by, submitted_by_user_id, submitted_at,
    mode, batch_code, catatan, source_type,
    pic_suhu_id, pic_suhu_name, pic_energi_id, pic_energi_name, draft_payload
  ) VALUES (
    p_log_date, p_shift, p_log_date, p_shift_code, 'DRAFT',
    COALESCE(v_user.full_name, 'Teknisi'), v_user.id, now(),
    'Normal', v_batch_code, trim(COALESCE(p_catatan, '')), 'Input Monitoring Web',
    p_pic_suhu_id, trim(COALESCE(p_pic_suhu_name, '')),
    p_pic_energi_id, trim(COALESCE(p_pic_energi_name, '')),
    COALESCE(p_draft_payload, '{}'::jsonb)
  )
  RETURNING id INTO v_log_id;

  RETURN v_log_id;
END;
$$;

-- 8H. Simpan Draft Activity / PM / WO saat Auto-Cutoff
CREATE OR REPLACE FUNCTION public.rpc_save_operational_draft(
  p_modul text, -- 'activity_logs' | 'pm_histories' | 'work_orders'
  p_operational_date date,
  p_shift_code text,
  p_title text DEFAULT '',
  p_pic_technician_ids uuid[] DEFAULT '{}',
  p_draft_payload jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user record;
  v_shift_no integer;
  v_id uuid;
  v_next_seq integer;
  v_code text;
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak untuk menyimpan draft operasional.';
  END IF;

  SELECT id, full_name INTO v_user
  FROM public.users
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  v_shift_no := CASE p_shift_code
    WHEN 'SHIFT_1' THEN 1
    WHEN 'SHIFT_2' THEN 2
    WHEN 'SHIFT_3' THEN 3
    ELSE 1
  END;

  IF p_modul = 'activity_logs' THEN
    PERFORM pg_advisory_xact_lock(hashtext('activity_log_no_seq'));
    SELECT COALESCE(MAX(no_log), 0) + 1 INTO v_next_seq FROM public.activity_logs;
    v_code := 'ACT-DRF-' || lpad(v_next_seq::text, 4, '0');
    INSERT INTO public.activity_logs (
      no_log, tahun, tanggal, shift, operational_date, shift_code,
      activity_code, planning_text, status, completion_status, approval_status,
      pic_technician_ids, draft_payload, created_by, created_by_name
    ) VALUES (
      v_next_seq,
      EXTRACT(YEAR FROM p_operational_date)::integer,
      p_operational_date,
      v_shift_no,
      p_operational_date,
      p_shift_code,
      v_code,
      COALESCE(NULLIF(trim(p_title), ''), 'Draft Auto-Cutoff Activity'),
      'DRAFT',
      'Temporary',
      'Draft',
      COALESCE(p_pic_technician_ids, '{}'),
      COALESCE(p_draft_payload, '{}'::jsonb),
      v_user.id,
      COALESCE(v_user.full_name, 'Teknisi')
    )
    RETURNING id INTO v_id;
    RETURN v_id;
  ELSIF p_modul = 'pm_histories' THEN
    PERFORM pg_advisory_xact_lock(hashtext('pmh_code_gen'));
    SELECT COALESCE(MAX((regexp_match(history_code, '(\d+)$'))[1]::integer), 0) + 1
    INTO v_next_seq
    FROM public.pm_histories
    WHERE history_code ~ '^PMH-\d+$';
    v_code := 'PMH-DRF-' || lpad(v_next_seq::text, 4, '0') || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 4);
    INSERT INTO public.pm_histories (
      history_code, mesin, tanggal, shift, operational_date, shift_code,
      status, pic_technician_ids, draft_payload, created_by, created_by_name
    ) VALUES (
      v_code,
      COALESCE(NULLIF(trim(p_title), ''), 'Draft PM Auto-Cutoff'),
      p_operational_date,
      v_shift_no,
      p_operational_date,
      p_shift_code,
      'DRAFT',
      COALESCE(p_pic_technician_ids, '{}'),
      COALESCE(p_draft_payload, '{}'::jsonb),
      v_user.id,
      COALESCE(v_user.full_name, 'Teknisi')
    )
    RETURNING id INTO v_id;
    RETURN v_id;
  ELSIF p_modul = 'work_orders' THEN
    PERFORM pg_advisory_xact_lock(hashtext('wo_number_gen_main'));
    SELECT COALESCE(MAX((regexp_match(wo_number, '(\d+)$'))[1]::integer), 0) + 1
    INTO v_next_seq
    FROM public.work_orders
    WHERE wo_number ~ '^WO-\d+$';
    v_code := 'WO-DRF-' || lpad(v_next_seq::text, 4, '0') || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 4);
    INSERT INTO public.work_orders (
      wo_number, problem_description, action_taken, priority, status,
      operational_date, shift_code, pic_technician_ids, draft_payload, requested_by
    ) VALUES (
      v_code,
      COALESCE(NULLIF(trim(p_title), ''), 'Draft WO Auto-Cutoff'),
      '',
      'Medium',
      'DRAFT',
      p_operational_date,
      p_shift_code,
      COALESCE(p_pic_technician_ids, '{}'),
      COALESCE(p_draft_payload, '{}'::jsonb),
      v_user.id
    )
    RETURNING id INTO v_id;
    RETURN v_id;
  END IF;

  RAISE EXCEPTION 'Modul draft tidak dikenali: %', p_modul;
END;
$$;

-- 8I. Ambil Seluruh Draft Milik Shift Tertentu (Untuk Top Bar Banner Shift Pemilik Draft)
CREATE OR REPLACE FUNCTION public.rpc_get_shift_drafts(
  p_shift_code text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_mon jsonb;
  v_act jsonb;
  v_pm jsonb;
  v_wo jsonb;
BEGIN
  IF NOT public.is_authenticated_active() THEN
    RETURN '[]'::jsonb;
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', id,
    'module', 'monitoring',
    'title', format('Monitoring Suhu & Energi (%s)', to_char(COALESCE(operational_date, log_date), 'DD/MM/YYYY')),
    'operational_date', COALESCE(operational_date, log_date),
    'shift_code', COALESCE(shift_code, 'SHIFT_' || shift),
    'draft_payload', COALESCE(draft_payload, '{}'::jsonb),
    'updated_at', submitted_at
  ) ORDER BY COALESCE(operational_date, log_date) DESC), '[]'::jsonb)
  INTO v_mon
  FROM public.monitoring_logs
  WHERE status = 'DRAFT'
    AND COALESCE(shift_code, 'SHIFT_' || shift) = p_shift_code;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', id,
    'module', 'activity',
    'title', format('Activity Log %s (%s)', COALESCE(activity_code, no_log::text), to_char(COALESCE(operational_date, tanggal), 'DD/MM/YYYY')),
    'operational_date', COALESCE(operational_date, tanggal),
    'shift_code', COALESCE(shift_code, 'SHIFT_' || shift),
    'draft_payload', COALESCE(draft_payload, '{}'::jsonb),
    'updated_at', updated_at
  ) ORDER BY COALESCE(operational_date, tanggal) DESC), '[]'::jsonb)
  INTO v_act
  FROM public.activity_logs
  WHERE status = 'DRAFT'
    AND COALESCE(shift_code, 'SHIFT_' || shift) = p_shift_code;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', id,
    'module', 'pm',
    'title', format('Checksheet PM %s (%s)', mesin, to_char(COALESCE(operational_date, tanggal), 'DD/MM/YYYY')),
    'operational_date', COALESCE(operational_date, tanggal),
    'shift_code', COALESCE(shift_code, 'SHIFT_' || COALESCE(shift, 1)),
    'draft_payload', COALESCE(draft_payload, '{}'::jsonb),
    'updated_at', created_at
  ) ORDER BY COALESCE(operational_date, tanggal) DESC), '[]'::jsonb)
  INTO v_pm
  FROM public.pm_histories
  WHERE status = 'DRAFT'
    AND COALESCE(shift_code, 'SHIFT_' || COALESCE(shift, 1)) = p_shift_code;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', id,
    'module', 'wo',
    'title', format('Work Order %s', wo_number),
    'operational_date', COALESCE(operational_date, (created_at AT TIME ZONE 'Asia/Jakarta')::date),
    'shift_code', COALESCE(shift_code, p_shift_code),
    'draft_payload', COALESCE(draft_payload, '{}'::jsonb),
    'updated_at', updated_at
  ) ORDER BY updated_at DESC), '[]'::jsonb)
  INTO v_wo
  FROM public.work_orders
  WHERE status = 'DRAFT'
    AND shift_code = p_shift_code;

  RETURN COALESCE(v_mon, '[]'::jsonb) || COALESCE(v_act, '[]'::jsonb) || COALESCE(v_pm, '[]'::jsonb) || COALESCE(v_wo, '[]'::jsonb);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_request_device_registration(text, text, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_super_admin_update_device(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_super_admin_set_user_devices(uuid, uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_log_device_access(text, text, jsonb, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_upsert_shift_active_session(date, text, uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_attach_shift_pic_metadata(text, uuid, date, text, uuid[], uuid, text, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_save_monitoring_draft(date, integer, text, uuid, text, uuid, text, jsonb, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_save_operational_draft(text, date, text, text, uuid[], jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_get_shift_drafts(text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 9. Row Level Security (RLS) pada Seluruh 6 Tabel Baru
-- ----------------------------------------------------------------------------

-- A. shift_rules_config
ALTER TABLE public.shift_rules_config ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "shift_rules_select_auth" ON public.shift_rules_config;
DROP POLICY IF EXISTS "shift_rules_write_admin" ON public.shift_rules_config;

CREATE POLICY "shift_rules_select_auth"
  ON public.shift_rules_config FOR SELECT TO authenticated
  USING (public.is_authenticated_active());

CREATE POLICY "shift_rules_write_admin"
  ON public.shift_rules_config FOR ALL TO authenticated
  USING (public.is_admin_or_super())
  WITH CHECK (public.is_admin_or_super());

-- B. shift_active_sessions
ALTER TABLE public.shift_active_sessions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "shift_sessions_select_auth" ON public.shift_active_sessions;
DROP POLICY IF EXISTS "shift_sessions_write_ops" ON public.shift_active_sessions;

CREATE POLICY "shift_sessions_select_auth"
  ON public.shift_active_sessions FOR SELECT TO authenticated
  USING (public.is_authenticated_active());

CREATE POLICY "shift_sessions_write_ops"
  ON public.shift_active_sessions FOR ALL TO authenticated
  USING (public.is_operational_role())
  WITH CHECK (public.is_operational_role());

-- C. registered_devices (Teknisi hanya bisa baca miliknya/semua token yang sesuai, mutasi via RPC atau Super Admin)
ALTER TABLE public.registered_devices ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "reg_devices_select_auth" ON public.registered_devices;
DROP POLICY IF EXISTS "reg_devices_manage_super_admin" ON public.registered_devices;

CREATE POLICY "reg_devices_select_auth"
  ON public.registered_devices FOR SELECT TO authenticated
  USING (public.is_authenticated_active());

CREATE POLICY "reg_devices_manage_super_admin"
  ON public.registered_devices FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

DROP POLICY IF EXISTS "reg_devices_delete_super_admin" ON public.registered_devices;
CREATE POLICY "reg_devices_delete_super_admin"
  ON public.registered_devices FOR DELETE TO authenticated
  USING (public.is_super_admin());

-- Pastikan event DELETE pada Supabase Realtime membawa kolom penuh termasuk device_token
ALTER TABLE public.registered_devices REPLICA IDENTITY FULL;

-- D. user_allowed_devices (User boleh lihat miliknya sendiri, Admin boleh lihat semua, hanya Super Admin yang boleh ubah/hapus)
ALTER TABLE public.user_allowed_devices ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "user_allowed_devices_select" ON public.user_allowed_devices;
DROP POLICY IF EXISTS "user_allowed_devices_manage_super_admin" ON public.user_allowed_devices;
DROP POLICY IF EXISTS "user_allowed_devices_delete_super_admin" ON public.user_allowed_devices;

CREATE POLICY "user_allowed_devices_select"
  ON public.user_allowed_devices FOR SELECT TO authenticated
  USING (
    public.is_authenticated_active()
    AND (user_id = auth.uid() OR public.is_admin_or_super())
  );

CREATE POLICY "user_allowed_devices_manage_super_admin"
  ON public.user_allowed_devices FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

CREATE POLICY "user_allowed_devices_delete_super_admin"
  ON public.user_allowed_devices FOR DELETE TO authenticated
  USING (public.is_super_admin());

-- E. device_access_logs (Admin & Super Admin baca semua; insert via RPC SECURITY DEFINER atau user sendiri)
ALTER TABLE public.device_access_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "device_logs_select_admin" ON public.device_access_logs;
DROP POLICY IF EXISTS "device_logs_insert_self" ON public.device_access_logs;

CREATE POLICY "device_logs_select_admin"
  ON public.device_access_logs FOR SELECT TO authenticated
  USING (public.is_admin_or_super() OR user_id = auth.uid());

CREATE POLICY "device_logs_insert_self"
  ON public.device_access_logs FOR INSERT TO authenticated
  WITH CHECK (public.is_authenticated_active() AND (user_id IS NULL OR user_id = auth.uid()));

-- F. factory_security_config (Semua user login boleh baca saklar/zona untuk evaluasi gate; hanya Super Admin boleh ubah)
ALTER TABLE public.factory_security_config ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "factory_sec_select_auth" ON public.factory_security_config;
DROP POLICY IF EXISTS "factory_sec_write_super_admin" ON public.factory_security_config;

CREATE POLICY "factory_sec_select_auth"
  ON public.factory_security_config FOR SELECT TO authenticated
  USING (public.is_authenticated_active());

CREATE POLICY "factory_sec_write_super_admin"
  ON public.factory_security_config FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- ----------------------------------------------------------------------------
-- 10. Publikasi `supabase_realtime` (Idempoten)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  tbl text;
  rt_tables text[] := ARRAY[
    'registered_devices',
    'user_allowed_devices',
    'shift_active_sessions',
    'shift_rules_config',
    'factory_security_config'
  ];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH tbl IN ARRAY rt_tables LOOP
      IF NOT EXISTS (
        SELECT 1
        FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = tbl
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
      END IF;
    END LOOP;
  END IF;
END $$;

COMMIT;
