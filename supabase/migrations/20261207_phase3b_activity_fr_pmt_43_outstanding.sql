-- ============================================================================
-- MTCCore LBI — FASE 3B (Modul 1): Database Schema, 1 Master Data Terpadu,
-- Activity Logbook FR.PMT.43-00, Linked Chain Outstanding, Serah Terima Shift,
-- Approval 6 Tingkat, & Silent Audit Super Admin
-- Idempoten & aman dijalankan berulang di Supabase SQL Editor.
-- ============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Ekspansi Role Approval & Departemen pada `public.users` + Helper RBAC
-- ----------------------------------------------------------------------------
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS approval_department text NOT NULL DEFAULT 'Global';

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
        'teknisi',
        'operator',
        'koordinator',
        'head_dept',
        'plant_manager',
        'admin_produksi',
        'admin_wh',
        'admin_qc',
        'manager',
        'viewer'
      )
    );

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.users'::regclass
      AND conname = 'users_approval_department_check'
  ) THEN
    ALTER TABLE public.users
      ADD CONSTRAINT users_approval_department_check
      CHECK (approval_department IN ('Facility', 'Machine', 'Global'));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.current_app_user_approval_dept()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(u.approval_department, 'Global')
  FROM public.users u
  WHERE u.auth_user_id = auth.uid()
    AND u.is_active = true
  LIMIT 1;
$$;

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
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin yang dapat membuat user.';
  END IF;

  IF p_role NOT IN (
    'super_admin', 'admin', 'teknisi', 'operator',
    'koordinator', 'head_dept', 'plant_manager',
    'admin_produksi', 'admin_wh', 'admin_qc', 'manager', 'viewer'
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

-- ----------------------------------------------------------------------------
-- 2. Single Source of Truth: Master Gedung & Area, Ruangan, Jenis Aktivitas,
--    Integrasi Master Aset Mesin & Master Alat Kerja (`tools_master`)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.master_areas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  area_code text NOT NULL UNIQUE,
  gedung text NOT NULL CHECK (gedung IN ('LBI 1', 'LBI 2', 'Non-Gedung')),
  area_name text NOT NULL,
  sort_order integer NOT NULL DEFAULT 1,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_master_areas_gedung ON public.master_areas (gedung, sort_order);

INSERT INTO public.master_areas (area_code, gedung, area_name, sort_order)
VALUES
  ('LBI1-PROD', 'LBI 1', 'Area Produksi', 1),
  ('LBI1-FAC',  'LBI 1', 'Area Facility', 2),
  ('LBI1-UTL',  'LBI 1', 'Area Utility',  3),
  ('LBI2-PROD', 'LBI 2', 'Area Produksi', 4),
  ('LBI2-FAC',  'LBI 2', 'Area Facility', 5),
  ('LBI2-UTL',  'LBI 2', 'Area Utility',  6),
  ('OUT-FAC',   'Non-Gedung', 'Area Facility', 7),
  ('OUT-UTL',   'Non-Gedung', 'Area Utility',  8)
ON CONFLICT (area_code) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.master_rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_code text NOT NULL UNIQUE,
  room_name text NOT NULL,
  area_id uuid NOT NULL REFERENCES public.master_areas(id) ON DELETE RESTRICT,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_master_rooms_area ON public.master_rooms (area_id, is_active);

-- Hubungkan `public.master_assets` ke `master_areas`, `master_rooms`, & `department` ('Facility'|'Machine')
ALTER TABLE public.master_assets
  ADD COLUMN IF NOT EXISTS area_id uuid REFERENCES public.master_areas(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS room_id uuid REFERENCES public.master_rooms(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS department text NOT NULL DEFAULT 'Machine';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.master_assets'::regclass
      AND conname = 'master_assets_department_check'
  ) THEN
    ALTER TABLE public.master_assets
      ADD CONSTRAINT master_assets_department_check
      CHECK (department IN ('Facility', 'Machine'));
  END IF;
END $$;

UPDATE public.master_assets
SET department = CASE
  WHEN divisi IN ('Facility', 'Utility') THEN 'Facility'
  ELSE 'Machine'
END
WHERE department IS DISTINCT FROM CASE
  WHEN divisi IN ('Facility', 'Utility') THEN 'Facility'
  ELSE 'Machine'
END;

CREATE INDEX IF NOT EXISTS idx_master_assets_area_room ON public.master_assets (area_id, room_id, department);

-- Perluas `public.tools_master` agar selaras penuh dengan kebutuhan Tools Tracking FR.PMT.43-00
ALTER TABLE public.tools_master
  ADD COLUMN IF NOT EXISTS uom text NOT NULL DEFAULT 'pcs',
  ADD COLUMN IF NOT EXISTS specification text NOT NULL DEFAULT '';

-- Master Jenis Aktivitas (Bawaan: Preventif, Perbaikan, WO, Audit + Custom Admin/Super Admin)
CREATE TABLE IF NOT EXISTS public.master_activity_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  is_default boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 10,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.master_activity_types (name, is_default, sort_order, is_active)
VALUES
  ('Preventif', true, 1, true),
  ('Perbaikan', true, 2, true),
  ('WO',        true, 3, true),
  ('Audit',     true, 4, true)
ON CONFLICT (name) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 3. Tabel Induk Linked Chain `public.activity_outstandings` & Upgrade `public.activity_logs`
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.activity_outstandings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  outstanding_code text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'Done')),
  temporary_sub_status text NOT NULL DEFAULT 'Jalan dengan catatan'
    CHECK (temporary_sub_status IN ('Jalan dengan catatan', 'Not Done')),
  bagian text NOT NULL DEFAULT 'Machine' CHECK (bagian IN ('Facility', 'Machine')),
  target_shift integer NOT NULL DEFAULT 1 CHECK (target_shift BETWEEN 1 AND 3),
  root_activity_id uuid,
  latest_activity_id uuid,
  closed_by_activity_id uuid,
  closed_at timestamptz,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_activity_outstandings_open ON public.activity_outstandings (status, target_shift, created_at DESC);

ALTER TABLE public.activity_logs
  ADD COLUMN IF NOT EXISTS activity_code text,
  ADD COLUMN IF NOT EXISTS bagian_dept text NOT NULL DEFAULT 'Machine',
  ADD COLUMN IF NOT EXISTS area_id uuid REFERENCES public.master_areas(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS room_id uuid REFERENCES public.master_rooms(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS room_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS is_non_machine boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS activity_types jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS planning_text text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS issue_text text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS issue_photos jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS detail_text text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS action_photos jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS result_photos jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS tools_out jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS tools_in jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS qc_checklist jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS completion_status text NOT NULL DEFAULT 'Final',
  ADD COLUMN IF NOT EXISTS temporary_sub_status text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS outstanding_id uuid REFERENCES public.activity_outstandings(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS parent_activity_id uuid REFERENCES public.activity_logs(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS signatures jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS approval_status text NOT NULL DEFAULT 'Draft',
  ADD COLUMN IF NOT EXISTS started_at timestamptz,
  ADD COLUMN IF NOT EXISTS finished_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.activity_logs'::regclass
      AND conname = 'activity_logs_bagian_dept_check'
  ) THEN
    ALTER TABLE public.activity_logs
      ADD CONSTRAINT activity_logs_bagian_dept_check
      CHECK (bagian_dept IN ('Facility', 'Machine'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.activity_logs'::regclass
      AND conname = 'activity_logs_completion_status_check'
  ) THEN
    ALTER TABLE public.activity_logs
      ADD CONSTRAINT activity_logs_completion_status_check
      CHECK (completion_status IN ('Temporary', 'Final'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.activity_logs'::regclass
      AND conname = 'activity_logs_temp_sub_status_check'
  ) THEN
    ALTER TABLE public.activity_logs
      ADD CONSTRAINT activity_logs_temp_sub_status_check
      CHECK (temporary_sub_status IN ('', 'Jalan dengan catatan', 'Not Done'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.activity_logs'::regclass
      AND conname = 'activity_logs_approval_status_check'
  ) THEN
    ALTER TABLE public.activity_logs
      ADD CONSTRAINT activity_logs_approval_status_check
      CHECK (approval_status IN ('Draft', 'TTD Teknisi', 'TTD Lengkap', 'Selesai'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_activity_logs_activity_code
  ON public.activity_logs (activity_code)
  WHERE activity_code IS NOT NULL AND activity_code <> '';

CREATE INDEX IF NOT EXISTS idx_activity_logs_outstanding ON public.activity_logs (outstanding_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_activity_logs_completion_approval ON public.activity_logs (completion_status, approval_status, tanggal DESC);

-- Backfill `activity_code` untuk log lama yang belum memiliki kode `ACT-YYYY/MM/NNNN`
WITH numbered AS (
  SELECT
    id,
    to_char(tanggal, 'YYYY/MM') AS ym,
    row_number() OVER (PARTITION BY to_char(tanggal, 'YYYY/MM') ORDER BY no_log, created_at) AS rn
  FROM public.activity_logs
  WHERE activity_code IS NULL OR trim(activity_code) = ''
)
UPDATE public.activity_logs al
SET activity_code = 'ACT-' || numbered.ym || '/' || lpad(numbered.rn::text, 4, '0')
FROM numbered
WHERE al.id = numbered.id;

-- ----------------------------------------------------------------------------
-- 4. Upgrade `public.shift_handovers` & Tabel Silent Audit `public.activity_audit_logs`
-- ----------------------------------------------------------------------------
ALTER TABLE public.shift_handovers
  ADD COLUMN IF NOT EXISTS from_shift integer,
  ADD COLUMN IF NOT EXISTS to_shift integer,
  ADD COLUMN IF NOT EXISTS target_user_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS outstanding_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS is_auto_generated boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_active_banner boolean NOT NULL DEFAULT true;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.shift_handovers'::regclass
      AND conname = 'shift_handovers_to_shift_check'
  ) THEN
    ALTER TABLE public.shift_handovers
      ADD CONSTRAINT shift_handovers_to_shift_check
      CHECK (to_shift IS NULL OR to_shift BETWEEN 1 AND 3);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_shift_handovers_banner ON public.shift_handovers (is_active_banner, to_shift, created_at DESC);

CREATE TABLE IF NOT EXISTS public.activity_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  activity_id uuid NOT NULL REFERENCES public.activity_logs(id) ON DELETE CASCADE,
  field_changed text NOT NULL,
  old_value jsonb,
  new_value jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_activity_audit_logs_act ON public.activity_audit_logs (activity_id, occurred_at DESC);

-- ----------------------------------------------------------------------------
-- 5. Fungsi RPC Atomik Fase 3B (`SECURITY DEFINER` + `FOR UPDATE` Lock)
-- ----------------------------------------------------------------------------

-- 5A. Submit Activity Logbook FR.PMT.43-00 (Reset Bulanan ACT-YYYY/MM/0001, Foto Wajib 1+1, Tools, Auto-Stock, Linked Chain & Auto-Handover Shift Berikutnya)
CREATE OR REPLACE FUNCTION public.rpc_submit_activity_fr43(
  p_bagian_dept text,                        -- 'Facility' | 'Machine'
  p_area_id uuid DEFAULT NULL,
  p_room_id uuid DEFAULT NULL,
  p_room_name text DEFAULT '',
  p_asset_id uuid DEFAULT NULL,
  p_is_non_machine boolean DEFAULT false,
  p_activity_types jsonb DEFAULT '[]'::jsonb,
  p_pic jsonb DEFAULT '[]'::jsonb,           -- [{ id, nama }]
  p_started_at timestamptz DEFAULT NULL,
  p_finished_at timestamptz DEFAULT NULL,
  p_planning_text text DEFAULT '',
  p_issue_text text DEFAULT '',
  p_issue_photos jsonb DEFAULT '[]'::jsonb,  -- min 1, max 3
  p_detail_text text DEFAULT '',
  p_action_photos jsonb DEFAULT '[]'::jsonb, -- max 3
  p_result_photos jsonb DEFAULT '[]'::jsonb, -- max 3 (action + result >= 1)
  p_tools_out jsonb DEFAULT '[]'::jsonb,     -- max 10: [{ tool_id, kode_alat, nama_alat, qty, uom }]
  p_tools_in jsonb DEFAULT '[]'::jsonb,      -- max 10
  p_parts jsonb DEFAULT '[]'::jsonb,         -- [{ sparepart_id, qty }]
  p_completion_status text DEFAULT 'Final',  -- 'Temporary' | 'Final'
  p_temporary_sub_status text DEFAULT '',    -- 'Jalan dengan catatan' | 'Not Done' (wajib jika Temporary)
  p_outstanding_id uuid DEFAULT NULL,
  p_parent_activity_id uuid DEFAULT NULL,
  p_signatures jsonb DEFAULT '{}'::jsonb,
  p_qc_checklist jsonb DEFAULT '[]'::jsonb,
  p_override_date date DEFAULT NULL,
  p_override_shift integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user record;
  v_asset record;
  v_area record;
  v_room record;
  v_wib_now timestamp := now() AT TIME ZONE 'Asia/Jakarta';
  v_eff_date date;
  v_eff_shift integer;
  v_next_shift integer;
  v_started timestamptz;
  v_finished timestamptz;
  v_durasi integer := 0;
  v_sched record;
  v_shift_start_ts timestamp;
  v_shift_end_ts timestamp;
  v_started_wib timestamp;
  v_finished_wib timestamp;
  v_ym text;
  v_next_seq integer;
  v_next_log integer;
  v_act_code text;
  v_act_id uuid;
  v_pic_names text := '';
  v_tool_elem jsonb;
  v_tool_rec record;
  v_tool_qty integer;
  v_part_elem jsonb;
  v_sp record;
  v_qty numeric;
  v_tx_id uuid;
  v_used_json jsonb := '[]'::jsonb;
  v_out_id uuid := p_outstanding_id;
  v_out_code text;
  v_out_seq integer;
  v_approval_status text := 'Draft';
  v_has_tek_sig boolean := false;
  v_has_qc_sig boolean := false;
  v_has_user_sig boolean := false;
  v_ho_code text;
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak untuk menyimpan Activity Logbook.';
  END IF;

  SELECT id, username, full_name, role INTO v_user
  FROM public.users
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  IF p_bagian_dept NOT IN ('Facility', 'Machine') THEN
    RAISE EXCEPTION 'Bagian harus Facility atau Machine.';
  END IF;

  IF p_completion_status NOT IN ('Temporary', 'Final') THEN
    RAISE EXCEPTION 'Status penyelesaian harus Temporary atau Final.';
  END IF;

  IF p_completion_status = 'Temporary'
     AND p_temporary_sub_status NOT IN ('Jalan dengan catatan', 'Not Done') THEN
    RAISE EXCEPTION 'Sub-status Temporary wajib dipilih (Jalan dengan catatan atau Not Done).';
  END IF;

  -- Validasi wajib minimal 1 foto di Blok b) & Blok c)
  IF jsonb_typeof(COALESCE(p_issue_photos, '[]'::jsonb)) <> 'array'
     OR jsonb_array_length(COALESCE(p_issue_photos, '[]'::jsonb)) < 1 THEN
    RAISE EXCEPTION 'Blok Issue & Kondisi Sebelumnya wajib melampirkan minimal 1 foto.';
  END IF;

  IF (jsonb_array_length(COALESCE(p_action_photos, '[]'::jsonb))
      + jsonb_array_length(COALESCE(p_result_photos, '[]'::jsonb))) < 1 THEN
    RAISE EXCEPTION 'Blok Rincian Aktivitas & Kondisi Setelahnya wajib melampirkan minimal 1 foto.';
  END IF;

  IF jsonb_array_length(COALESCE(p_issue_photos, '[]'::jsonb)) > 3
     OR jsonb_array_length(COALESCE(p_action_photos, '[]'::jsonb)) > 3
     OR jsonb_array_length(COALESCE(p_result_photos, '[]'::jsonb)) > 3 THEN
    RAISE EXCEPTION 'Jumlah slot foto melebihi batas maksimal (3 Issue, 3 Langkah, 3 Hasil).';
  END IF;

  IF jsonb_array_length(COALESCE(p_tools_out, '[]'::jsonb)) > 10
     OR jsonb_array_length(COALESCE(p_tools_in, '[]'::jsonb)) > 10 THEN
    RAISE EXCEPTION 'Daftar peralatan maksimal 10 baris.';
  END IF;

  -- Tanggal, Shift, Jam: Teknisi terkunci waktu server WIB absolut
  IF v_user.role IN ('super_admin', 'admin') AND p_override_date IS NOT NULL THEN
    v_eff_date := p_override_date;
  ELSE
    v_eff_date := v_wib_now::date;
  END IF;

  IF v_user.role IN ('super_admin', 'admin') AND p_override_shift BETWEEN 1 AND 3 THEN
    v_eff_shift := p_override_shift;
  ELSE
    v_eff_shift := CASE
      WHEN EXTRACT(HOUR FROM v_wib_now) >= 7 AND EXTRACT(HOUR FROM v_wib_now) < 15 THEN 1
      WHEN EXTRACT(HOUR FROM v_wib_now) >= 15 AND EXTRACT(HOUR FROM v_wib_now) < 23 THEN 2
      ELSE 3
    END;
  END IF;

  v_next_shift := CASE v_eff_shift WHEN 1 THEN 2 WHEN 2 THEN 3 ELSE 1 END;

  v_started := COALESCE(p_started_at, now());
  v_finished := COALESCE(p_finished_at, now());
  IF v_finished < v_started THEN
    v_finished := v_finished + interval '1 day';
  END IF;
  v_durasi := GREATEST(0, round(EXTRACT(EPOCH FROM (v_finished - v_started)) / 60.0)::integer);

  -- Validasi Jendela Pengisian (jam kerja + extend) & rentang Jam Mulai/Selesai sesuai Pengaturan Shift MTC
  IF NOT public.is_admin_or_super() THEN
    IF NOT public.is_within_shift_module_window(v_eff_date, v_eff_shift, 'activity') THEN
      RAISE EXCEPTION 'Jendela pengisian Activity Logbook Shift % sedang ditutup. Hubungi Admin untuk Extend di Database > Teknisi > Pengaturan Shift.', v_eff_shift;
    END IF;

    SELECT start_time, end_time INTO v_sched
    FROM public.shift_schedules
    WHERE shift = v_eff_shift AND is_active = true
    LIMIT 1;

    IF v_sched.start_time IS NOT NULL AND v_sched.end_time IS NOT NULL THEN
      v_shift_start_ts := v_eff_date::timestamp + v_sched.start_time::time;
      v_shift_end_ts := v_eff_date::timestamp + v_sched.end_time::time
        + CASE WHEN v_sched.end_time::time <= v_sched.start_time::time THEN interval '1 day' ELSE interval '0 day' END;
      v_started_wib := v_started AT TIME ZONE 'Asia/Jakarta';
      v_finished_wib := v_finished AT TIME ZONE 'Asia/Jakarta';

      IF v_started_wib < v_shift_start_ts OR v_started_wib > v_shift_end_ts
         OR v_finished_wib < v_shift_start_ts OR v_finished_wib > v_shift_end_ts THEN
        RAISE EXCEPTION 'Jam Mulai dan Jam Selesai harus berada dalam rentang jam kerja Shift % (% - % WIB).',
          v_eff_shift, to_char(v_sched.start_time::time, 'HH24:MI'), to_char(v_sched.end_time::time, 'HH24:MI');
      END IF;
    END IF;
  END IF;

  -- Validasi stok peralatan kerja dibawa (max sesuai stok tersedia di tools_master)
  FOR v_tool_elem IN SELECT * FROM jsonb_array_elements(COALESCE(p_tools_out, '[]'::jsonb))
  LOOP
    v_tool_qty := COALESCE((v_tool_elem ->> 'qty')::integer, 0);
    IF v_tool_qty <= 0 THEN CONTINUE; END IF;
    IF NULLIF(trim(COALESCE(v_tool_elem ->> 'tool_id', '')), '') IS NOT NULL THEN
      SELECT id, nama_alat, jumlah_tersedia INTO v_tool_rec
      FROM public.tools_master
      WHERE id = (v_tool_elem ->> 'tool_id')::uuid
      FOR UPDATE;
      IF v_tool_rec.id IS NULL THEN
        RAISE EXCEPTION 'Alat kerja tidak ditemukan di Master Alat.';
      END IF;
      IF v_tool_qty > v_tool_rec.jumlah_tersedia THEN
        RAISE EXCEPTION 'Jumlah alat "%" (%) melebihi stok tersedia (%).',
          v_tool_rec.nama_alat, v_tool_qty, v_tool_rec.jumlah_tersedia;
      END IF;
    END IF;
  END LOOP;

  -- Lookup Area, Ruangan, & Mesin
  IF p_area_id IS NOT NULL THEN
    SELECT id, gedung, area_name INTO v_area FROM public.master_areas WHERE id = p_area_id;
  END IF;
  IF p_room_id IS NOT NULL THEN
    SELECT id, room_name INTO v_room FROM public.master_rooms WHERE id = p_room_id;
  END IF;
  IF NOT p_is_non_machine AND p_asset_id IS NOT NULL THEN
    SELECT id, asset_code, asset_name, lokasi INTO v_asset FROM public.master_assets WHERE id = p_asset_id;
  END IF;

  SELECT COALESCE(string_agg(elem ->> 'nama', ', '), v_user.full_name)
  INTO v_pic_names
  FROM jsonb_array_elements(COALESCE(p_pic, '[]'::jsonb)) elem;

  -- Generate nomor urut reset bulanan ACT-YYYY/MM/0001 secara atomik
  v_ym := to_char(v_eff_date, 'YYYY/MM');
  PERFORM pg_advisory_xact_lock(hashtext('act_code_gen_' || v_ym));

  SELECT COALESCE(MAX((regexp_match(activity_code, '(\d+)$'))[1]::integer), 0) + 1
  INTO v_next_seq
  FROM public.activity_logs
  WHERE activity_code LIKE ('ACT-' || v_ym || '/%');
  v_act_code := 'ACT-' || v_ym || '/' || lpad(v_next_seq::text, 4, '0');

  PERFORM pg_advisory_xact_lock(hashtext('activity_no_log_gen'));
  SELECT COALESCE(MAX(no_log), 0) + 1 INTO v_next_log FROM public.activity_logs;

  -- Potong stok sparepart atomik (Auto-Stock Sync)
  FOR v_part_elem IN SELECT * FROM jsonb_array_elements(COALESCE(p_parts, '[]'::jsonb))
  LOOP
    v_qty := COALESCE((v_part_elem ->> 'qty')::numeric, 0);
    IF v_qty <= 0 THEN CONTINUE; END IF;

    SELECT id, part_code, part_name, unit INTO v_sp
    FROM public.master_spareparts
    WHERE id = (v_part_elem ->> 'sparepart_id')::uuid;
    IF v_sp.id IS NULL THEN
      RAISE EXCEPTION 'Sparepart tidak ditemukan.';
    END IF;

    v_tx_id := public.fn_deduct_sparepart_stock(
      v_sp.id, v_qty, NULL, v_act_code, 'ACTIVITY',
      COALESCE(v_asset.lokasi, v_area.area_name, ''),
      v_pic_names,
      format('Pemakaian Activity %s', v_act_code),
      v_user.id
    );

    v_used_json := v_used_json || jsonb_build_object(
      'sparepart_id', v_sp.id,
      'part_code', v_sp.part_code,
      'part_name', v_sp.part_name,
      'unit', v_sp.unit,
      'qty', v_qty,
      'tx_id', v_tx_id
    );
  END LOOP;

  -- Evaluasi status awal TTD
  v_has_tek_sig := jsonb_array_length(COALESCE(p_signatures -> 'teknisi', '[]'::jsonb)) > 0;
  v_has_qc_sig := NULLIF(trim(COALESCE(p_signatures -> 'qc' ->> 'path', '')), '') IS NOT NULL;
  v_has_user_sig := NULLIF(trim(COALESCE(p_signatures -> 'user' ->> 'path', '')), '') IS NOT NULL;
  IF v_has_tek_sig AND v_has_qc_sig AND v_has_user_sig THEN
    v_approval_status := 'TTD Lengkap';
  ELSIF v_has_tek_sig THEN
    v_approval_status := 'TTD Teknisi';
  ELSE
    v_approval_status := 'Draft';
  END IF;

  -- Kelola rantai Outstanding (Create jika Temporary baru)
  IF p_completion_status = 'Temporary' AND v_out_id IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('out_code_gen_' || v_ym));
    SELECT COALESCE(MAX((regexp_match(outstanding_code, '(\d+)$'))[1]::integer), 0) + 1
    INTO v_out_seq
    FROM public.activity_outstandings
    WHERE outstanding_code LIKE ('OUT-' || v_ym || '/%');
    v_out_code := 'OUT-' || v_ym || '/' || lpad(v_out_seq::text, 4, '0');

    INSERT INTO public.activity_outstandings (
      outstanding_code, status, temporary_sub_status, bagian, target_shift, created_by
    ) VALUES (
      v_out_code, 'Open', p_temporary_sub_status, p_bagian_dept, v_next_shift, v_user.id
    )
    RETURNING id INTO v_out_id;
  END IF;

  INSERT INTO public.activity_logs (
    no_log, activity_code, tahun, tanggal, shift, pic, pic_names,
    waktu_mulai, waktu_akhir, started_at, finished_at, durasi_menit,
    jenis_pekerjaan, gedung, bagian, bagian_dept, lokasi,
    area_id, room_id, room_name, asset_id, is_non_machine,
    id_mesin, nama_mesin, kategori_ampoe,
    activity_types, planning_text, issue_text, issue_photos,
    detail_text, action_photos, result_photos,
    problems, do_action, tools_out, tools_in, qc_checklist,
    part_used, status, completion_status, temporary_sub_status,
    outstanding_id, parent_activity_id, signatures, approval_status,
    created_by, created_by_name
  ) VALUES (
    v_next_log, v_act_code, EXTRACT(YEAR FROM v_eff_date)::integer, v_eff_date, v_eff_shift,
    COALESCE(p_pic, '[]'::jsonb), COALESCE(NULLIF(v_pic_names, ''), v_user.full_name),
    (v_started AT TIME ZONE 'Asia/Jakarta')::time,
    (v_finished AT TIME ZONE 'Asia/Jakarta')::time,
    v_started, v_finished, v_durasi,
    COALESCE((p_activity_types ->> 0), 'Perbaikan'),
    COALESCE(v_area.gedung, 'LBI 1'),
    CASE WHEN p_bagian_dept = 'Facility' THEN 'Facility' ELSE 'Mesin Produksi' END,
    p_bagian_dept,
    COALESCE(v_asset.lokasi, v_area.area_name, ''),
    p_area_id, p_room_id, COALESCE(v_room.room_name, trim(COALESCE(p_room_name, ''))),
    CASE WHEN p_is_non_machine THEN NULL ELSE p_asset_id END,
    p_is_non_machine,
    CASE WHEN p_is_non_machine THEN 'NON-MESIN' ELSE COALESCE(v_asset.asset_code, '') END,
    CASE WHEN p_is_non_machine THEN 'Umum / Non-Mesin' ELSE COALESCE(v_asset.asset_name, '') END,
    'M',
    COALESCE(p_activity_types, '[]'::jsonb),
    trim(COALESCE(p_planning_text, '')),
    trim(COALESCE(p_issue_text, '')),
    COALESCE(p_issue_photos, '[]'::jsonb),
    trim(COALESCE(p_detail_text, '')),
    COALESCE(p_action_photos, '[]'::jsonb),
    COALESCE(p_result_photos, '[]'::jsonb),
    trim(COALESCE(p_issue_text, '')),
    trim(COALESCE(p_detail_text, '')),
    COALESCE(p_tools_out, '[]'::jsonb),
    COALESCE(p_tools_in, '[]'::jsonb),
    COALESCE(p_qc_checklist, '[]'::jsonb),
    v_used_json,
    CASE WHEN p_completion_status = 'Final' THEN 'Selesai' ELSE 'Pending' END,
    p_completion_status,
    CASE WHEN p_completion_status = 'Temporary' THEN p_temporary_sub_status ELSE '' END,
    v_out_id,
    p_parent_activity_id,
    COALESCE(p_signatures, '{}'::jsonb),
    v_approval_status,
    v_user.id,
    v_user.full_name
  )
  RETURNING id INTO v_act_id;

  -- Update rantai Outstanding + Auto Serah Terima Shift + Notifikasi
  IF v_out_id IS NOT NULL THEN
    IF p_completion_status = 'Temporary' THEN
      UPDATE public.activity_outstandings
      SET status = 'Open',
          temporary_sub_status = p_temporary_sub_status,
          target_shift = v_next_shift,
          root_activity_id = COALESCE(root_activity_id, v_act_id),
          latest_activity_id = v_act_id,
          updated_at = now()
      WHERE id = v_out_id;

      UPDATE public.shift_handovers
      SET is_active_banner = false,
          updated_at = now()
      WHERE is_active_banner = true
        AND outstanding_ids ? v_out_id::text;

      v_ho_code := 'ST-' || to_char(v_wib_now, 'YYYYMMDDHH24MISS') || '-' || lpad((floor(random() * 90 + 10))::int::text, 2, '0');
      INSERT INTO public.shift_handovers (
        handover_code, tanggal, shift, nama_shift, from_shift, to_shift,
        dari_user_id, dari_nama, dari_username,
        catatan, hal_penting, outstanding_ids,
        is_auto_generated, is_active_banner, status
      ) VALUES (
        v_ho_code, v_eff_date, v_eff_shift, format('Shift %s -> Shift %s', v_eff_shift, v_next_shift),
        v_eff_shift, v_next_shift,
        v_user.id, v_user.full_name, v_user.username,
        format('Activity %s berstatus Temporary (%s): %s', v_act_code, p_temporary_sub_status, left(trim(COALESCE(p_issue_text, '')), 180)),
        format('Tindak lanjut dari %s (%s)', v_act_code, COALESCE(v_asset.asset_name, 'Umum / Non-Mesin')),
        jsonb_build_array(v_out_id),
        true, true, 'Menunggu Serah Terima'
      );

      INSERT INTO public.notifications (
        target_audience, judul, pesan, tautan_modul, ref_id, tipe, created_by
      ) VALUES (
        jsonb_build_array('super_admin', 'admin', 'koordinator', 'teknisi'),
        format('Outstanding %s (%s • %s)', v_act_code, p_temporary_sub_status, p_bagian_dept),
        format('Diteruskan otomatis ke Shift %s oleh %s: %s', v_next_shift, v_user.full_name, left(trim(COALESCE(p_issue_text, '')), 140)),
        'outstanding_activity',
        v_act_code,
        CASE WHEN p_temporary_sub_status = 'Not Done' THEN 'kritis' ELSE 'waspada' END,
        v_user.id
      );
    ELSE
      -- Final: tutup rantai Outstanding & nonaktifkan banner otomatis terkait
      UPDATE public.activity_outstandings
      SET status = 'Done',
          latest_activity_id = v_act_id,
          closed_by_activity_id = v_act_id,
          closed_at = now(),
          updated_at = now()
      WHERE id = v_out_id;

      UPDATE public.shift_handovers
      SET is_active_banner = false,
          status = 'Diterima',
          diterima_user_id = v_user.id,
          diterima_oleh = v_user.full_name,
          diterima_username = v_user.username,
          diterima_pada = now(),
          updated_at = now()
      WHERE is_active_banner = true
        AND outstanding_ids ? v_out_id::text;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'id', v_act_id,
    'activity_code', v_act_code,
    'no_log', v_next_log,
    'outstanding_id', v_out_id,
    'approval_status', v_approval_status,
    'durasi_menit', v_durasi
  );
END;
$$;

-- 5B. Tanda Tangan 6 Tingkat & Gate Approval (`Teknisi` -> `QC` -> `User` -> `Koordinator` -> `Head Dept` -> `Plant Manager`)
CREATE OR REPLACE FUNCTION public.rpc_sign_activity_fr43(
  p_activity_id uuid,
  p_slot text,                  -- 'teknisi' | 'qc' | 'user' | 'koordinator' | 'head_dept' | 'plant_manager'
  p_signer_name text,
  p_storage_path text,
  p_public_url text DEFAULT '',
  p_qc_checklist jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor record;
  v_act record;
  v_sigs jsonb;
  v_entry jsonb;
  v_elem jsonb;
  v_has_tek boolean;
  v_has_qc boolean;
  v_has_user boolean;
  v_has_koor boolean;
  v_has_head boolean;
  v_has_pm boolean;
  v_next_approval text;
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak untuk membubuhkan tanda tangan.';
  END IF;

  IF p_slot NOT IN ('teknisi', 'qc', 'user', 'koordinator', 'head_dept', 'plant_manager') THEN
    RAISE EXCEPTION 'Slot TTD tidak valid: %', p_slot;
  END IF;

  IF trim(COALESCE(p_storage_path, '')) = '' THEN
    RAISE EXCEPTION 'Gambar tanda tangan wajib digoreskan.';
  END IF;

  SELECT id, full_name, role, approval_department INTO v_actor
  FROM public.users
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  SELECT * INTO v_act
  FROM public.activity_logs
  WHERE id = p_activity_id
  FOR UPDATE;

  IF v_act.id IS NULL THEN
    RAISE EXCEPTION 'Activity tidak ditemukan.';
  END IF;

  v_sigs := COALESCE(v_act.signatures, '{}'::jsonb);

  -- Validasi Checklist QC wajib saat TTD QC
  IF p_slot = 'qc' AND p_qc_checklist IS NOT NULL THEN
    IF jsonb_array_length(p_qc_checklist) < 6 THEN
      RAISE EXCEPTION 'Daftar pengecekan QC (6 item) wajib dilengkapi.';
    END IF;
    FOR v_elem IN SELECT * FROM jsonb_array_elements(p_qc_checklist)
    LOOP
      IF (v_elem ->> 'status') = 'Not OK' AND length(trim(COALESCE(v_elem ->> 'keterangan', ''))) < 2 THEN
        RAISE EXCEPTION 'Keterangan wajib diisi untuk item pengecekan QC berstatus Not OK.';
      END IF;
    END LOOP;
  END IF;

  -- Gate Approval Berjenjang (Super Admin bypass)
  IF v_actor.role <> 'super_admin' THEN
    v_has_tek := jsonb_array_length(COALESCE(v_sigs -> 'teknisi', '[]'::jsonb)) > 0;
    v_has_qc := NULLIF(trim(COALESCE(v_sigs -> 'qc' ->> 'path', '')), '') IS NOT NULL;
    v_has_user := NULLIF(trim(COALESCE(v_sigs -> 'user' ->> 'path', '')), '') IS NOT NULL;
    v_has_koor := NULLIF(trim(COALESCE(v_sigs -> 'koordinator' ->> 'path', '')), '') IS NOT NULL;
    v_has_head := NULLIF(trim(COALESCE(v_sigs -> 'head_dept' ->> 'path', '')), '') IS NOT NULL;

    IF p_slot = 'koordinator' THEN
      IF v_actor.role NOT IN ('koordinator', 'admin') THEN
        RAISE EXCEPTION 'Hanya Koordinator yang dapat menandatangani kolom Koordinator.';
      END IF;
      IF v_actor.role = 'koordinator' AND v_actor.approval_department NOT IN ('Global', v_act.bagian_dept) THEN
        RAISE EXCEPTION 'Koordinator bagian % tidak berwenang menyetujui activity bagian %.', v_actor.approval_department, v_act.bagian_dept;
      END IF;
      IF NOT (v_has_tek AND v_has_qc AND v_has_user) THEN
        RAISE EXCEPTION 'TTD Belum Lengkap: TTD Teknisi, QC, dan User wajib lengkap sebelum approval Koordinator.';
      END IF;
    ELSIF p_slot = 'head_dept' THEN
      IF v_actor.role <> 'head_dept' THEN
        RAISE EXCEPTION 'Hanya Head Dept yang dapat menandatangani kolom Mengetahui Head Dept.';
      END IF;
      IF v_actor.approval_department NOT IN ('Global', v_act.bagian_dept) THEN
        RAISE EXCEPTION 'Head Dept bagian % tidak berwenang menyetujui activity bagian %.', v_actor.approval_department, v_act.bagian_dept;
      END IF;
      IF NOT v_has_koor THEN
        RAISE EXCEPTION 'Menunggu TTD Koordinator terlebih dahulu.';
      END IF;
    ELSIF p_slot = 'plant_manager' THEN
      IF v_actor.role <> 'plant_manager' THEN
        RAISE EXCEPTION 'Hanya Plant Manager yang dapat menandatangani kolom Plant Manager.';
      END IF;
      IF NOT v_has_head THEN
        RAISE EXCEPTION 'Menunggu TTD Head Dept terlebih dahulu.';
      END IF;
    END IF;
  END IF;

  v_entry := jsonb_build_object(
    'name', COALESCE(NULLIF(trim(p_signer_name), ''), CASE WHEN v_actor.role = 'super_admin' THEN '' ELSE v_actor.full_name END),
    'path', trim(p_storage_path),
    'url', trim(COALESCE(p_public_url, '')),
    'signed_at', now()
  );

  IF p_slot = 'teknisi' THEN
    v_sigs := jsonb_set(
      v_sigs,
      '{teknisi}',
      COALESCE(v_sigs -> 'teknisi', '[]'::jsonb) || v_entry
    );
  ELSE
    v_sigs := jsonb_set(v_sigs, ARRAY[p_slot], v_entry);
  END IF;

  -- Hitung status approval terbaru
  v_has_tek := jsonb_array_length(COALESCE(v_sigs -> 'teknisi', '[]'::jsonb)) > 0;
  v_has_qc := NULLIF(trim(COALESCE(v_sigs -> 'qc' ->> 'path', '')), '') IS NOT NULL;
  v_has_user := NULLIF(trim(COALESCE(v_sigs -> 'user' ->> 'path', '')), '') IS NOT NULL;
  v_has_koor := NULLIF(trim(COALESCE(v_sigs -> 'koordinator' ->> 'path', '')), '') IS NOT NULL;
  v_has_head := NULLIF(trim(COALESCE(v_sigs -> 'head_dept' ->> 'path', '')), '') IS NOT NULL;
  v_has_pm := NULLIF(trim(COALESCE(v_sigs -> 'plant_manager' ->> 'path', '')), '') IS NOT NULL;

  IF v_has_tek AND v_has_qc AND v_has_user AND v_has_koor AND v_has_head AND v_has_pm THEN
    v_next_approval := 'Selesai';
  ELSIF v_has_tek AND v_has_qc AND v_has_user THEN
    v_next_approval := 'TTD Lengkap';
  ELSIF v_has_tek THEN
    v_next_approval := 'TTD Teknisi';
  ELSE
    v_next_approval := 'Draft';
  END IF;

  UPDATE public.activity_logs
  SET signatures = v_sigs,
      qc_checklist = COALESCE(p_qc_checklist, qc_checklist),
      approval_status = v_next_approval,
      updated_at = now()
  WHERE id = v_act.id;

  -- Silent audit jika Super Admin melengkapi TTD
  IF v_actor.role = 'super_admin' THEN
    INSERT INTO public.activity_audit_logs (user_id, activity_id, field_changed, old_value, new_value)
    VALUES (v_actor.id, v_act.id, 'signatures.' || p_slot, v_act.signatures -> p_slot, v_entry);
  END IF;

  RETURN jsonb_build_object(
    'id', v_act.id,
    'activity_code', v_act.activity_code,
    'approval_status', v_next_approval
  );
END;
$$;

-- 5C. Override Target Shift Outstanding / Serah Terima (Admin & Super Admin)
CREATE OR REPLACE FUNCTION public.rpc_override_outstanding_shift(
  p_outstanding_id uuid,
  p_target_shift integer,
  p_target_user_ids jsonb DEFAULT '[]'::jsonb,
  p_catatan text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin record;
  v_out record;
  v_wib_now timestamp := now() AT TIME ZONE 'Asia/Jakarta';
  v_ho_code text;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat mengatur target shift Outstanding.';
  END IF;

  IF p_target_shift NOT IN (1, 2, 3) THEN
    RAISE EXCEPTION 'Target shift harus 1, 2, atau 3.';
  END IF;

  SELECT id, username, full_name INTO v_admin
  FROM public.users
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  SELECT * INTO v_out
  FROM public.activity_outstandings
  WHERE id = p_outstanding_id
  FOR UPDATE;

  IF v_out.id IS NULL OR v_out.status <> 'Open' THEN
    RAISE EXCEPTION 'Outstanding tidak ditemukan atau sudah selesai (Done).';
  END IF;

  UPDATE public.activity_outstandings
  SET target_shift = p_target_shift,
      updated_at = now()
  WHERE id = v_out.id;

  UPDATE public.shift_handovers
  SET is_active_banner = false,
      updated_at = now()
  WHERE is_active_banner = true
    AND outstanding_ids ? v_out.id::text;

  v_ho_code := 'ST-OVR-' || to_char(v_wib_now, 'YYYYMMDDHH24MISS');
  INSERT INTO public.shift_handovers (
    handover_code, tanggal, shift, nama_shift, from_shift, to_shift,
    dari_user_id, dari_nama, dari_username,
    catatan, hal_penting, target_user_ids, outstanding_ids,
    is_auto_generated, is_active_banner, status
  ) VALUES (
    v_ho_code, v_wib_now::date, p_target_shift, format('Override -> Shift %s', p_target_shift),
    v_out.target_shift, p_target_shift,
    v_admin.id, v_admin.full_name, v_admin.username,
    COALESCE(NULLIF(trim(p_catatan), ''), format('Penjadwalan ulang Outstanding %s ke Shift %s.', v_out.outstanding_code, p_target_shift)),
    format('Outstanding %s (%s)', v_out.outstanding_code, v_out.temporary_sub_status),
    COALESCE(p_target_user_ids, '[]'::jsonb),
    jsonb_build_array(v_out.id),
    false, true, 'Menunggu Serah Terima'
  );

  INSERT INTO public.notifications (
    target_audience, judul, pesan, tautan_modul, ref_id, tipe, created_by
  ) VALUES (
    jsonb_build_array('super_admin', 'admin', 'koordinator', 'teknisi'),
    format('Penugasan Outstanding %s -> Shift %s', v_out.outstanding_code, p_target_shift),
    COALESCE(NULLIF(trim(p_catatan), ''), format('Outstanding %s diarahkan ke Shift %s oleh %s.', v_out.outstanding_code, p_target_shift, v_admin.full_name)),
    'outstanding_activity',
    v_out.outstanding_code,
    'waspada',
    v_admin.id
  );

  RETURN jsonb_build_object('outstanding_id', v_out.id, 'target_shift', p_target_shift, 'handover_code', v_ho_code);
END;
$$;

-- 5D. Silent Edit Activity oleh Super Admin (tanpa tampilkan nama Super Admin di form/TTD)
CREATE OR REPLACE FUNCTION public.rpc_super_admin_edit_activity(
  p_activity_id uuid,
  p_patch jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sa record;
  v_old_rec record;
  v_old_json jsonb;
  v_key text;
  v_new_val jsonb;
  v_allowed_fields text[] := ARRAY[
    'tanggal', 'shift', 'bagian_dept', 'planning_text', 'issue_text',
    'detail_text', 'activity_types', 'issue_photos', 'action_photos',
    'result_photos', 'tools_out', 'tools_in', 'qc_checklist',
    'completion_status', 'temporary_sub_status', 'signatures', 'approval_status'
  ];
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin yang dapat melakukan silent edit activity.';
  END IF;

  SELECT id INTO v_sa FROM public.users WHERE auth_user_id = auth.uid() AND is_active = true LIMIT 1;

  SELECT * INTO v_old_rec FROM public.activity_logs WHERE id = p_activity_id FOR UPDATE;
  IF v_old_rec.id IS NULL THEN
    RAISE EXCEPTION 'Activity tidak ditemukan.';
  END IF;

  v_old_json := to_jsonb(v_old_rec);

  UPDATE public.activity_logs
  SET
    tanggal              = COALESCE((p_patch ->> 'tanggal')::date, tanggal),
    shift                = COALESCE((p_patch ->> 'shift')::integer, shift),
    bagian_dept          = COALESCE(p_patch ->> 'bagian_dept', bagian_dept),
    planning_text        = COALESCE(p_patch ->> 'planning_text', planning_text),
    issue_text           = COALESCE(p_patch ->> 'issue_text', issue_text),
    detail_text          = COALESCE(p_patch ->> 'detail_text', detail_text),
    activity_types       = COALESCE(p_patch -> 'activity_types', activity_types),
    issue_photos         = COALESCE(p_patch -> 'issue_photos', issue_photos),
    action_photos        = COALESCE(p_patch -> 'action_photos', action_photos),
    result_photos        = COALESCE(p_patch -> 'result_photos', result_photos),
    tools_out            = COALESCE(p_patch -> 'tools_out', tools_out),
    tools_in             = COALESCE(p_patch -> 'tools_in', tools_in),
    qc_checklist         = COALESCE(p_patch -> 'qc_checklist', qc_checklist),
    completion_status    = COALESCE(p_patch ->> 'completion_status', completion_status),
    temporary_sub_status = COALESCE(p_patch ->> 'temporary_sub_status', temporary_sub_status),
    signatures           = COALESCE(p_patch -> 'signatures', signatures),
    approval_status      = COALESCE(p_patch ->> 'approval_status', approval_status),
    updated_at           = now()
  WHERE id = p_activity_id;

  FOREACH v_key IN ARRAY v_allowed_fields LOOP
    IF p_patch ? v_key THEN
      v_new_val := p_patch -> v_key;
      IF (v_old_json -> v_key) IS DISTINCT FROM v_new_val THEN
        INSERT INTO public.activity_audit_logs (user_id, activity_id, field_changed, old_value, new_value)
        VALUES (v_sa.id, p_activity_id, v_key, v_old_json -> v_key, v_new_val);
      END IF;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('id', p_activity_id, 'audited', true);
END;
$$;

GRANT EXECUTE ON FUNCTION public.current_app_user_approval_dept() TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_submit_activity_fr43(text, uuid, uuid, text, uuid, boolean, jsonb, jsonb, timestamptz, timestamptz, text, text, jsonb, text, jsonb, jsonb, jsonb, jsonb, jsonb, text, text, uuid, uuid, jsonb, jsonb, date, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_sign_activity_fr43(uuid, text, text, text, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_override_outstanding_shift(uuid, integer, jsonb, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_super_admin_edit_activity(uuid, jsonb) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. Row Level Security (RLS) Ketat & Audit Triggers Fase 3B
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  tbl text;
  admin_tables text[] := ARRAY['master_areas', 'master_rooms', 'master_activity_types'];
BEGIN
  FOREACH tbl IN ARRAY admin_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_select_auth', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_write_admin', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.is_authenticated_active())',
      tbl || '_select_auth', tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (public.is_admin_or_super()) WITH CHECK (public.is_admin_or_super())',
      tbl || '_write_admin', tbl
    );
  END LOOP;
END $$;

ALTER TABLE public.activity_outstandings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "activity_outstandings_select_auth" ON public.activity_outstandings;
DROP POLICY IF EXISTS "activity_outstandings_write_admin" ON public.activity_outstandings;
CREATE POLICY "activity_outstandings_select_auth"
  ON public.activity_outstandings FOR SELECT TO authenticated
  USING (public.is_authenticated_active());
CREATE POLICY "activity_outstandings_write_admin"
  ON public.activity_outstandings FOR ALL TO authenticated
  USING (public.is_admin_or_super())
  WITH CHECK (public.is_admin_or_super());

-- activity_audit_logs: immutable, hanya Super Admin yang bisa membaca; penulisan via RPC SECURITY DEFINER
ALTER TABLE public.activity_audit_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "activity_audit_logs_select_super" ON public.activity_audit_logs;
CREATE POLICY "activity_audit_logs_select_super"
  ON public.activity_audit_logs FOR SELECT TO authenticated
  USING (public.is_super_admin());

COMMIT;