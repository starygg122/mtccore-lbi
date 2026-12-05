-- ============================================================================
-- MTCCore LBI — FASE 0: Fondasi Skema Inti, RBAC, Audit Trigger & Storage RLS
-- Idempoten & aman dijalankan di Supabase SQL Editor tanpa menimpa data berjalan.
-- ============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Perluasan Tabel public.users & Constraint Role
-- ----------------------------------------------------------------------------
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS legacy_user_id text,
  ADD COLUMN IF NOT EXISTS jabatan text DEFAULT '',
  ADD COLUMN IF NOT EXISTS alias text DEFAULT '',
  ADD COLUMN IF NOT EXISTS menu_access jsonb DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS must_change_password boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS last_login_at timestamptz,
  ADD COLUMN IF NOT EXISTS failed_attempts integer DEFAULT 0,
  ADD COLUMN IF NOT EXISTS locked_until timestamptz;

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
        'admin_produksi',
        'admin_wh',
        'admin_qc',
        'manager',
        'viewer'
      )
    );
EXCEPTION
  WHEN undefined_table THEN NULL;
END $$;

-- ----------------------------------------------------------------------------
-- 2. Pembaruan Fungsi Helper RBAC & RPC Manajemen User
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_admin_or_super()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.current_app_user_role() IN ('super_admin', 'admin');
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
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin yang dapat membuat user.';
  END IF;

  IF p_role NOT IN (
    'super_admin',
    'admin',
    'teknisi',
    'operator',
    'admin_produksi',
    'admin_wh',
    'admin_qc',
    'manager',
    'viewer'
  ) THEN
    RAISE EXCEPTION 'Role tidak valid: %', p_role;
  END IF;

  IF length(COALESCE(p_password, '')) < 6 THEN
    RAISE EXCEPTION 'Password minimal 6 karakter.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.users WHERE lower(username) = v_clean_username) THEN
    RAISE EXCEPTION 'Username % sudah terdaftar.', v_clean_username;
  END IF;

  INSERT INTO auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
    created_at, updated_at, confirmation_token, recovery_token,
    email_change_token_new, email_change
  ) VALUES (
    '00000000-0000-0000-0000-000000000000',
    v_auth_id,
    'authenticated',
    'authenticated',
    v_email,
    extensions.crypt(p_password, extensions.gen_salt('bf')),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('username', v_clean_username, 'full_name', trim(p_full_name)),
    now(),
    now(),
    '', '', '', ''
  );

  INSERT INTO auth.identities (
    id, user_id, identity_data, provider, provider_id,
    last_sign_in_at, created_at, updated_at
  ) VALUES (
    gen_random_uuid(),
    v_auth_id,
    jsonb_build_object('sub', v_auth_id::text, 'email', v_email),
    'email',
    v_auth_id::text,
    now(),
    now(),
    now()
  );

  INSERT INTO public.users (
    auth_user_id, username, full_name, role, department, password, is_active
  ) VALUES (
    v_auth_id,
    v_clean_username,
    trim(p_full_name),
    p_role,
    COALESCE(NULLIF(trim(p_department), ''), 'Maintenance'),
    'MANAGED_BY_SUPABASE_AUTH',
    true
  )
  RETURNING id INTO v_user_id;

  RETURN v_user_id;
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. Tabel Inti Fase 0
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.app_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role_key text NOT NULL UNIQUE,
  nama_role text NOT NULL,
  deskripsi text DEFAULT '',
  default_menu_access jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.app_settings (
  key text PRIMARY KEY,
  namespace text NOT NULL DEFAULT 'core' CHECK (namespace IN ('core', 'fitur', 'pm', 'wo', 'suhu', 'gudangku')),
  value jsonb NOT NULL DEFAULT 'null'::jsonb,
  keterangan text DEFAULT '',
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  username text NOT NULL DEFAULT 'system',
  aksi text NOT NULL,
  modul text NOT NULL,
  table_name text,
  record_id text,
  detail text DEFAULT '',
  old_data jsonb,
  new_data jsonb,
  device_info text DEFAULT '',
  is_archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_occurred_at ON public.audit_logs (occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_modul_table ON public.audit_logs (modul, table_name);

CREATE TABLE IF NOT EXISTS public.attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  modul text NOT NULL CHECK (modul IN ('WO', 'MESIN', 'SUHU', 'PM', 'LBI', 'ACTIVITY', 'GUDANGKU')),
  ref_code text NOT NULL,
  ref_uuid uuid,
  storage_bucket text NOT NULL,
  storage_path text NOT NULL,
  legacy_drive_id text,
  jenis text DEFAULT 'Bukti',
  keterangan text DEFAULT '',
  uploaded_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_attachments_ref ON public.attachments (modul, ref_code);

CREATE TABLE IF NOT EXISTS public.digital_signatures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  modul text NOT NULL CHECK (modul IN ('WO', 'GDK_REQ', 'LAPORAN', 'PM', 'ACT')),
  ref_code text NOT NULL,
  ref_uuid uuid,
  jenis text NOT NULL CHECK (
    jenis IN ('Pemohon', 'Pelapor', 'Head', 'Admin', 'Teknisi1', 'Teknisi2', 'Teknisi3', 'QC', 'User', 'SPV', 'Penyerahan', 'Persetujuan')
  ),
  signer_name text NOT NULL DEFAULT '',
  signer_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  storage_path text NOT NULL,
  signed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_digital_signatures_ref ON public.digital_signatures (modul, ref_code);

CREATE TABLE IF NOT EXISTS public.saved_signatures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text,
  user_id uuid REFERENCES public.users(id) ON DELETE CASCADE,
  username text NOT NULL,
  nama_ttd text NOT NULL,
  jabatan text DEFAULT '',
  storage_path text NOT NULL,
  is_default boolean NOT NULL DEFAULT false,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 4. Fungsi Trigger Audit Otomatis Generik (`audit_row_changes`)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.audit_row_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_username text := 'system';
  v_record_id text;
  v_old jsonb := NULL;
  v_new jsonb := NULL;
BEGIN
  SELECT id, username
  INTO v_user_id, v_username
  FROM public.users
  WHERE auth_user_id = auth.uid()
  LIMIT 1;

  IF v_username IS NULL THEN
    v_username := COALESCE(auth.jwt() ->> 'email', 'system');
  END IF;

  IF TG_OP = 'DELETE' THEN
    v_old := to_jsonb(OLD) - 'password';
    v_record_id := COALESCE(v_old ->> 'id', v_old ->> 'key', '');
  ELSIF TG_OP = 'INSERT' THEN
    v_new := to_jsonb(NEW) - 'password';
    v_record_id := COALESCE(v_new ->> 'id', v_new ->> 'key', '');
  ELSE
    v_old := to_jsonb(OLD) - 'password';
    v_new := to_jsonb(NEW) - 'password';
    v_record_id := COALESCE(v_new ->> 'id', v_new ->> 'key', '');
  END IF;

  INSERT INTO public.audit_logs (
    user_id,
    username,
    aksi,
    modul,
    table_name,
    record_id,
    detail,
    old_data,
    new_data
  ) VALUES (
    v_user_id,
    COALESCE(v_username, 'system'),
    TG_OP,
    TG_TABLE_NAME,
    TG_TABLE_NAME,
    v_record_id,
    format('%s pada %I.%I', TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME),
    v_old,
    v_new
  );

  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_users ON public.users;
CREATE TRIGGER trg_audit_users
  AFTER INSERT OR UPDATE OR DELETE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_changes();

DROP TRIGGER IF EXISTS trg_audit_app_roles ON public.app_roles;
CREATE TRIGGER trg_audit_app_roles
  AFTER INSERT OR UPDATE OR DELETE ON public.app_roles
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_changes();

DROP TRIGGER IF EXISTS trg_audit_app_settings ON public.app_settings;
CREATE TRIGGER trg_audit_app_settings
  AFTER INSERT OR UPDATE OR DELETE ON public.app_settings
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_changes();

-- ----------------------------------------------------------------------------
-- 5. Row Level Security (RLS) Ketat di Seluruh Tabel Fase 0
-- ----------------------------------------------------------------------------
ALTER TABLE public.app_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.digital_signatures ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saved_signatures ENABLE ROW LEVEL SECURITY;

-- app_roles
DROP POLICY IF EXISTS "app_roles_select_auth" ON public.app_roles;
DROP POLICY IF EXISTS "app_roles_write_super" ON public.app_roles;
CREATE POLICY "app_roles_select_auth"
  ON public.app_roles FOR SELECT TO authenticated
  USING (public.is_authenticated_active());
CREATE POLICY "app_roles_write_super"
  ON public.app_roles FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- app_settings
DROP POLICY IF EXISTS "app_settings_select_auth" ON public.app_settings;
DROP POLICY IF EXISTS "app_settings_write_super" ON public.app_settings;
CREATE POLICY "app_settings_select_auth"
  ON public.app_settings FOR SELECT TO authenticated
  USING (public.is_authenticated_active());
CREATE POLICY "app_settings_write_super"
  ON public.app_settings FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- audit_logs (immutable untuk user biasa; trigger/RPC SECURITY DEFINER menulis otomatis)
DROP POLICY IF EXISTS "audit_logs_select_admin" ON public.audit_logs;
DROP POLICY IF EXISTS "audit_logs_insert_auth" ON public.audit_logs;
DROP POLICY IF EXISTS "audit_logs_insert_admin" ON public.audit_logs;
CREATE POLICY "audit_logs_select_admin"
  ON public.audit_logs FOR SELECT TO authenticated
  USING (public.is_admin_or_super());
CREATE POLICY "audit_logs_insert_admin"
  ON public.audit_logs FOR INSERT TO authenticated
  WITH CHECK (public.is_admin_or_super());

-- attachments
DROP POLICY IF EXISTS "attachments_select_auth" ON public.attachments;
DROP POLICY IF EXISTS "attachments_insert_ops" ON public.attachments;
DROP POLICY IF EXISTS "attachments_manage_admin" ON public.attachments;
DROP POLICY IF EXISTS "attachments_delete_admin" ON public.attachments;
CREATE POLICY "attachments_select_auth"
  ON public.attachments FOR SELECT TO authenticated
  USING (public.is_authenticated_active());
CREATE POLICY "attachments_insert_ops"
  ON public.attachments FOR INSERT TO authenticated
  WITH CHECK (public.is_operational_role());
CREATE POLICY "attachments_manage_admin"
  ON public.attachments FOR UPDATE TO authenticated
  USING (public.is_admin_or_super())
  WITH CHECK (public.is_admin_or_super());
CREATE POLICY "attachments_delete_admin"
  ON public.attachments FOR DELETE TO authenticated
  USING (public.is_admin_or_super());

-- digital_signatures
DROP POLICY IF EXISTS "digital_signatures_select_auth" ON public.digital_signatures;
DROP POLICY IF EXISTS "digital_signatures_insert_ops" ON public.digital_signatures;
DROP POLICY IF EXISTS "digital_signatures_manage_admin" ON public.digital_signatures;
DROP POLICY IF EXISTS "digital_signatures_delete_admin" ON public.digital_signatures;
CREATE POLICY "digital_signatures_select_auth"
  ON public.digital_signatures FOR SELECT TO authenticated
  USING (public.is_authenticated_active());
CREATE POLICY "digital_signatures_insert_ops"
  ON public.digital_signatures FOR INSERT TO authenticated
  WITH CHECK (public.is_operational_role());
CREATE POLICY "digital_signatures_manage_admin"
  ON public.digital_signatures FOR UPDATE TO authenticated
  USING (public.is_admin_or_super())
  WITH CHECK (public.is_admin_or_super());
CREATE POLICY "digital_signatures_delete_admin"
  ON public.digital_signatures FOR DELETE TO authenticated
  USING (public.is_admin_or_super());

-- saved_signatures
DROP POLICY IF EXISTS "saved_signatures_select_auth" ON public.saved_signatures;
DROP POLICY IF EXISTS "saved_signatures_write_admin_or_owner" ON public.saved_signatures;
DROP POLICY IF EXISTS "saved_signatures_update_admin_or_owner" ON public.saved_signatures;
DROP POLICY IF EXISTS "saved_signatures_delete_super" ON public.saved_signatures;
CREATE POLICY "saved_signatures_select_auth"
  ON public.saved_signatures FOR SELECT TO authenticated
  USING (public.is_authenticated_active());
CREATE POLICY "saved_signatures_write_admin_or_owner"
  ON public.saved_signatures FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin_or_super()
    OR user_id IN (SELECT id FROM public.users WHERE auth_user_id = auth.uid())
  );
CREATE POLICY "saved_signatures_update_admin_or_owner"
  ON public.saved_signatures FOR UPDATE TO authenticated
  USING (
    public.is_admin_or_super()
    OR user_id IN (SELECT id FROM public.users WHERE auth_user_id = auth.uid())
  )
  WITH CHECK (
    public.is_admin_or_super()
    OR user_id IN (SELECT id FROM public.users WHERE auth_user_id = auth.uid())
  );
CREATE POLICY "saved_signatures_delete_super"
  ON public.saved_signatures FOR DELETE TO authenticated
  USING (public.is_super_admin());

-- ----------------------------------------------------------------------------
-- 6. Storage Buckets & RLS Policies (cmms-attachments & cmms-signatures)
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public)
VALUES
  ('monitoring-photos', 'monitoring-photos', true),
  ('cmms-attachments', 'cmms-attachments', true),
  ('cmms-signatures', 'cmms-signatures', true)
ON CONFLICT (id) DO NOTHING;

DO $$
DECLARE
  pol record;
BEGIN
  FOR pol IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND (
        policyname LIKE 'cmms_attachments_%'
        OR policyname LIKE 'cmms_signatures_%'
      )
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects', pol.policyname);
  END LOOP;
END $$;

CREATE POLICY "cmms_attachments_select_auth"
  ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'cmms-attachments' AND public.is_authenticated_active());
CREATE POLICY "cmms_attachments_insert_ops"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'cmms-attachments' AND public.is_operational_role());
CREATE POLICY "cmms_attachments_update_ops"
  ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'cmms-attachments' AND public.is_operational_role())
  WITH CHECK (bucket_id = 'cmms-attachments' AND public.is_operational_role());
CREATE POLICY "cmms_attachments_delete_admin"
  ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'cmms-attachments' AND public.is_admin_or_super());

CREATE POLICY "cmms_signatures_select_auth"
  ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'cmms-signatures' AND public.is_authenticated_active());
CREATE POLICY "cmms_signatures_insert_ops"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'cmms-signatures' AND public.is_operational_role());
CREATE POLICY "cmms_signatures_update_ops"
  ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'cmms-signatures' AND public.is_operational_role())
  WITH CHECK (bucket_id = 'cmms-signatures' AND public.is_operational_role());
CREATE POLICY "cmms_signatures_delete_admin"
  ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'cmms-signatures' AND public.is_admin_or_super());

COMMIT;
