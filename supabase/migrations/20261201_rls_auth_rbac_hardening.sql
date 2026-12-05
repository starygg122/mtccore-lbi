-- ============================================================================
-- MTCCore LBI — Tahap 3: Hardening Auth, RBAC, dan Row Level Security (RLS)
-- Jalankan skrip ini di Supabase Dashboard -> SQL Editor
-- ============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Pastikan tabel public.users terhubung ke auth.users dan mendukung role 'operator'
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS auth_user_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL;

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
    CHECK (role IN ('super_admin', 'admin', 'teknisi', 'operator'));
EXCEPTION
  WHEN undefined_table THEN NULL;
END $$;

-- 2. Backfill akun existing di public.users ke Supabase Auth (auth.users & auth.identities)
--    Email internal: <username>@mtccore.lbi
DO $$
DECLARE
  u_rec record;
  v_email text;
  v_auth_id uuid;
  v_raw_pw text;
BEGIN
  FOR u_rec IN
    SELECT id, username, full_name, password, auth_user_id
    FROM public.users
    WHERE auth_user_id IS NULL
  LOOP
    v_email := lower(trim(u_rec.username)) || '@mtccore.lbi';
    v_raw_pw := COALESCE(NULLIF(u_rec.password, ''), '123456');

    SELECT id INTO v_auth_id FROM auth.users WHERE email = v_email LIMIT 1;

    IF v_auth_id IS NULL THEN
      v_auth_id := gen_random_uuid();
      INSERT INTO auth.users (
        instance_id,
        id,
        aud,
        role,
        email,
        encrypted_password,
        email_confirmed_at,
        raw_app_meta_data,
        raw_user_meta_data,
        created_at,
        updated_at,
        confirmation_token,
        recovery_token,
        email_change_token_new,
        email_change
      ) VALUES (
        '00000000-0000-0000-0000-000000000000',
        v_auth_id,
        'authenticated',
        'authenticated',
        v_email,
        extensions.crypt(v_raw_pw, extensions.gen_salt('bf')),
        now(),
        '{"provider":"email","providers":["email"]}'::jsonb,
        jsonb_build_object('username', lower(trim(u_rec.username)), 'full_name', u_rec.full_name),
        now(),
        now(),
        '',
        '',
        '',
        ''
      );

      INSERT INTO auth.identities (
        id,
        user_id,
        identity_data,
        provider,
        provider_id,
        last_sign_in_at,
        created_at,
        updated_at
      ) VALUES (
        gen_random_uuid(),
        v_auth_id,
        jsonb_build_object('sub', v_auth_id::text, 'email', v_email),
        'email',
        v_auth_id::text,
        now(),
        now(),
        now()
      )
      ON CONFLICT DO NOTHING;
    END IF;

    UPDATE public.users
    SET auth_user_id = v_auth_id,
        password = 'MANAGED_BY_SUPABASE_AUTH'
    WHERE id = u_rec.id;
  END LOOP;
END $$;

-- 3. Cabut akses baca/ubah kolom password di public.users dari role klien (anon & authenticated)
REVOKE SELECT (password) ON public.users FROM anon, authenticated;
REVOKE UPDATE (password) ON public.users FROM anon, authenticated;
REVOKE INSERT (password) ON public.users FROM anon, authenticated;

-- 4. Fungsi Helper RBAC & Profil Aman (SECURITY DEFINER)
CREATE OR REPLACE FUNCTION public.current_app_user_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT u.role
  FROM public.users u
  WHERE u.auth_user_id = auth.uid()
    AND u.is_active = true
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_authenticated_active()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.current_app_user_role() IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.current_app_user_role() = 'super_admin';
$$;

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
  SELECT public.current_app_user_role() IN ('super_admin', 'admin', 'teknisi', 'operator');
$$;

DROP FUNCTION IF EXISTS public.get_my_profile();
CREATE OR REPLACE FUNCTION public.get_my_profile()
RETURNS TABLE (
  id text,
  username text,
  full_name text,
  role text,
  department text,
  is_active boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT u.id::text, u.username, u.full_name, u.role, u.department, u.is_active
  FROM public.users u
  WHERE u.auth_user_id = auth.uid()
     OR lower(u.username) = split_part(lower(COALESCE(auth.jwt() ->> 'email', '')), '@', 1)
  ORDER BY (u.auth_user_id = auth.uid()) DESC
  LIMIT 1;
$$;

-- RPC Khusus Super Admin: Buat User Baru di auth.users + public.users tanpa expose service_role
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

  IF p_role NOT IN ('super_admin', 'admin', 'teknisi', 'operator') THEN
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
    v_auth_id, v_clean_username, trim(p_full_name), p_role, COALESCE(NULLIF(trim(p_department), ''), 'Maintenance'), 'MANAGED_BY_SUPABASE_AUTH', true
  )
  RETURNING id INTO v_user_id;

  RETURN v_user_id;
END;
$$;

-- RPC Khusus Super Admin: Reset Password User di auth.users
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
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin yang dapat mereset password.';
  END IF;

  IF length(COALESCE(p_new_password, '')) < 6 THEN
    RAISE EXCEPTION 'Password minimal 6 karakter.';
  END IF;

  SELECT auth_user_id INTO v_auth_id FROM public.users WHERE id = p_user_id;
  IF v_auth_id IS NULL THEN
    RAISE EXCEPTION 'Akun Auth untuk user ini tidak ditemukan.';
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

GRANT EXECUTE ON FUNCTION public.get_my_profile() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_user(text, text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_reset_user_password(uuid, text) TO authenticated;

-- 5. Bersihkan seluruh kebijakan RLS lama agar tidak ada policy permisif tersisa
DO $$
DECLARE
  pol record;
  tbl text;
  tables text[] := ARRAY[
    'users',
    'app_users',
    'master_assets',
    'master_spareparts',
    'sparepart_transactions',
    'work_orders',
    'monitoring_items',
    'shift_schedules',
    'monitoring_logs',
    'monitoring_log_details'
  ];
BEGIN
  FOREACH tbl IN ARRAY tables LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
      FOR pol IN
        SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = tbl
      LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, tbl);
      END LOOP;
    END IF;
  END LOOP;
END $$;

-- 6. Kebijakan RLS Ketat per Tabel
-- A. public.users
CREATE POLICY "users_select_authenticated"
  ON public.users FOR SELECT TO authenticated
  USING (
    auth_user_id = auth.uid()
    OR lower(username) = split_part(lower(COALESCE(auth.jwt() ->> 'email', '')), '@', 1)
    OR public.is_authenticated_active()
  );

CREATE POLICY "users_insert_super_admin"
  ON public.users FOR INSERT TO authenticated
  WITH CHECK (public.is_super_admin());

CREATE POLICY "users_update_super_admin"
  ON public.users FOR UPDATE TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

CREATE POLICY "users_delete_super_admin"
  ON public.users FOR DELETE TO authenticated
  USING (public.is_super_admin());

-- B. public.app_users (tabel legacy jika masih ada)
DO $$
BEGIN
  IF to_regclass('public.app_users') IS NOT NULL THEN
    CREATE POLICY "app_users_super_admin_only"
      ON public.app_users FOR ALL TO authenticated
      USING (public.is_super_admin())
      WITH CHECK (public.is_super_admin());
  END IF;
END $$;

-- C. public.master_assets
CREATE POLICY "master_assets_select_auth"
  ON public.master_assets FOR SELECT TO authenticated
  USING (public.is_authenticated_active());

CREATE POLICY "master_assets_write_admin"
  ON public.master_assets FOR ALL TO authenticated
  USING (public.is_admin_or_super())
  WITH CHECK (public.is_admin_or_super());

-- D. public.master_spareparts (operasional: admin, teknisi, operator)
CREATE POLICY "master_spareparts_select_auth"
  ON public.master_spareparts FOR SELECT TO authenticated
  USING (public.is_authenticated_active());

CREATE POLICY "master_spareparts_insert_ops"
  ON public.master_spareparts FOR INSERT TO authenticated
  WITH CHECK (public.is_operational_role());

CREATE POLICY "master_spareparts_update_ops"
  ON public.master_spareparts FOR UPDATE TO authenticated
  USING (public.is_operational_role())
  WITH CHECK (public.is_operational_role());

CREATE POLICY "master_spareparts_delete_admin"
  ON public.master_spareparts FOR DELETE TO authenticated
  USING (public.is_admin_or_super());

-- E. public.sparepart_transactions
CREATE POLICY "sparepart_tx_select_auth"
  ON public.sparepart_transactions FOR SELECT TO authenticated
  USING (public.is_authenticated_active());

CREATE POLICY "sparepart_tx_insert_ops"
  ON public.sparepart_transactions FOR INSERT TO authenticated
  WITH CHECK (public.is_operational_role());

CREATE POLICY "sparepart_tx_admin_manage"
  ON public.sparepart_transactions FOR UPDATE TO authenticated
  USING (public.is_admin_or_super())
  WITH CHECK (public.is_admin_or_super());

CREATE POLICY "sparepart_tx_admin_delete"
  ON public.sparepart_transactions FOR DELETE TO authenticated
  USING (public.is_admin_or_super());

-- F. public.work_orders (operasional: admin, teknisi, operator; super_admin tidak input WO lapangan)
CREATE POLICY "work_orders_select_auth"
  ON public.work_orders FOR SELECT TO authenticated
  USING (public.is_authenticated_active());

CREATE POLICY "work_orders_insert_ops"
  ON public.work_orders FOR INSERT TO authenticated
  WITH CHECK (public.is_operational_role());

CREATE POLICY "work_orders_update_ops"
  ON public.work_orders FOR UPDATE TO authenticated
  USING (public.is_operational_role())
  WITH CHECK (public.is_operational_role());

CREATE POLICY "work_orders_delete_admin"
  ON public.work_orders FOR DELETE TO authenticated
  USING (public.is_admin_or_super());

-- G. public.monitoring_items (batas min/max suhu: hanya super_admin yang boleh ubah)
CREATE POLICY "monitoring_items_select_auth"
  ON public.monitoring_items FOR SELECT TO authenticated
  USING (public.is_authenticated_active());

CREATE POLICY "monitoring_items_write_super_admin"
  ON public.monitoring_items FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- H. public.shift_schedules (aturan shift MTC: hanya super_admin yang boleh ubah)
CREATE POLICY "shift_schedules_select_auth"
  ON public.shift_schedules FOR SELECT TO authenticated
  USING (public.is_authenticated_active());

CREATE POLICY "shift_schedules_write_super_admin"
  ON public.shift_schedules FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- I. public.monitoring_logs (input suhu oleh teknisi/operator/admin; hapus oleh super_admin/admin)
CREATE POLICY "monitoring_logs_select_auth"
  ON public.monitoring_logs FOR SELECT TO authenticated
  USING (public.is_authenticated_active());

CREATE POLICY "monitoring_logs_insert_ops"
  ON public.monitoring_logs FOR INSERT TO authenticated
  WITH CHECK (public.is_operational_role());

CREATE POLICY "monitoring_logs_update_ops"
  ON public.monitoring_logs FOR UPDATE TO authenticated
  USING (public.is_operational_role())
  WITH CHECK (public.is_operational_role());

CREATE POLICY "monitoring_logs_delete_admin"
  ON public.monitoring_logs FOR DELETE TO authenticated
  USING (public.is_admin_or_super());

-- J. public.monitoring_log_details
CREATE POLICY "monitoring_log_details_select_auth"
  ON public.monitoring_log_details FOR SELECT TO authenticated
  USING (public.is_authenticated_active());

CREATE POLICY "monitoring_log_details_insert_ops"
  ON public.monitoring_log_details FOR INSERT TO authenticated
  WITH CHECK (public.is_operational_role());

CREATE POLICY "monitoring_log_details_update_ops"
  ON public.monitoring_log_details FOR UPDATE TO authenticated
  USING (public.is_operational_role())
  WITH CHECK (public.is_operational_role());

CREATE POLICY "monitoring_log_details_delete_ops_or_admin"
  ON public.monitoring_log_details FOR DELETE TO authenticated
  USING (public.is_operational_role() OR public.is_admin_or_super());

-- 7. Kebijakan RLS Storage Bucket: monitoring-photos
DO $$
DECLARE
  pol record;
BEGIN
  FOR pol IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND policyname LIKE 'monitoring_photos_%'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects', pol.policyname);
  END LOOP;
END $$;

CREATE POLICY "monitoring_photos_select_auth"
  ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'monitoring-photos' AND public.is_authenticated_active());

CREATE POLICY "monitoring_photos_insert_ops"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'monitoring-photos' AND public.is_operational_role());

CREATE POLICY "monitoring_photos_update_ops"
  ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'monitoring-photos' AND public.is_operational_role())
  WITH CHECK (bucket_id = 'monitoring-photos' AND public.is_operational_role());

CREATE POLICY "monitoring_photos_delete_admin"
  ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'monitoring-photos' AND public.is_admin_or_super());

COMMIT;
