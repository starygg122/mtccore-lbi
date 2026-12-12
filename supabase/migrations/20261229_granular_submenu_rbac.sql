-- ============================================================================
-- MIGRATION: Granular Sub-Menu RBAC (CRUD: view / create / edit / delete)
-- File: supabase/migrations/20261229_granular_submenu_rbac.sql
-- Safe & Idempotent: Backward-compatible with legacy 'LTEH' strings and empty {}
-- ============================================================================

-- 1. Pastikan kolom JSONB menu_access / default_menu_access ada dengan default '{}'
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS menu_access jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.app_roles
  ADD COLUMN IF NOT EXISTS default_menu_access jsonb NOT NULL DEFAULT '{}'::jsonb;

UPDATE public.users SET menu_access = '{}'::jsonb WHERE menu_access IS NULL;
UPDATE public.app_roles SET default_menu_access = '{}'::jsonb WHERE default_menu_access IS NULL;

-- 2. RLS policy app_roles: Admin & Super Admin dapat memperbarui role non-super_admin,
--    sedangkan Super Admin memiliki kontrol penuh dan tidak dapat terkunci sendiri.
DROP POLICY IF EXISTS "app_roles_update_admin_non_super" ON public.app_roles;
CREATE POLICY "app_roles_update_admin_non_super"
  ON public.app_roles FOR UPDATE TO authenticated
  USING (public.is_admin_or_super() AND role_key <> 'super_admin')
  WITH CHECK (public.is_admin_or_super() AND role_key <> 'super_admin');

-- 3. RPC SECURITY DEFINER untuk mengambil hak akses efektif user aktif
--    (menggabungkan app_roles.default_menu_access + users.menu_access)
CREATE OR REPLACE FUNCTION public.get_my_effective_permissions()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_user record;
  v_role_access jsonb := '{}'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object(
      'user_id', NULL,
      'role', NULL,
      'role_menu_access', '{}'::jsonb,
      'user_menu_access', '{}'::jsonb
    );
  END IF;

  SELECT u.id, u.role, COALESCE(u.menu_access, '{}'::jsonb) AS menu_access
  INTO v_user
  FROM public.users u
  WHERE u.auth_user_id = v_uid
    AND u.is_active = true
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'user_id', NULL,
      'role', NULL,
      'role_menu_access', '{}'::jsonb,
      'user_menu_access', '{}'::jsonb
    );
  END IF;

  SELECT COALESCE(r.default_menu_access, '{}'::jsonb)
  INTO v_role_access
  FROM public.app_roles r
  WHERE r.role_key = v_user.role
  LIMIT 1;

  RETURN jsonb_build_object(
    'user_id', v_user.id,
    'role', v_user.role,
    'role_menu_access', COALESCE(v_role_access, '{}'::jsonb),
    'user_menu_access', COALESCE(v_user.menu_access, '{}'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_my_effective_permissions() TO authenticated;

-- 4. RPC SECURITY DEFINER untuk Admin/Super Admin menyimpan granular menu_access per user
--    (dengan proteksi anti-eskalasi & anti-lockout akun super_admin)
CREATE OR REPLACE FUNCTION public.admin_update_user_menu_access(
  p_user_id uuid,
  p_menu_access jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role text := public.current_app_user_role();
  v_target record;
  v_clean jsonb := COALESCE(p_menu_access, '{}'::jsonb);
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat mengatur hak akses akun.';
  END IF;

  SELECT id, username, role
  INTO v_target
  FROM public.users
  WHERE id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Akun pengguna tidak ditemukan.';
  END IF;

  IF v_target.role = 'super_admin' THEN
    RAISE EXCEPTION 'Akun Super Admin selalu memiliki akses penuh (Full CRUD) permanen dan tidak dapat dibatasi.';
  END IF;

  IF jsonb_typeof(v_clean) <> 'object' THEN
    RAISE EXCEPTION 'Format menu_access harus berupa objek JSONB.';
  END IF;

  UPDATE public.users
  SET menu_access = v_clean,
      updated_at = now()
  WHERE id = p_user_id;

  INSERT INTO public.audit_logs (
    table_name,
    record_id,
    action,
    changed_by,
    new_data
  ) VALUES (
    'users',
    p_user_id::text,
    'UPDATE_RBAC_OVERRIDE',
    auth.uid(),
    jsonb_build_object(
      'target_username', v_target.username,
      'target_role', v_target.role,
      'caller_role', v_caller_role,
      'keys_count', (SELECT count(*) FROM jsonb_object_keys(v_clean))
    )
  );

  RETURN jsonb_build_object('ok', true, 'user_id', p_user_id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_update_user_menu_access(uuid, jsonb) TO authenticated;

-- 5. Publikasikan app_roles & users ke Supabase Realtime (idempotent)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'app_roles'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.app_roles;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'users'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.users;
  END IF;
EXCEPTION
  WHEN OTHERS THEN
    -- Abaikan bila publication supabase_realtime tidak ada pada lingkungan non-standar
    NULL;
END $$;

NOTIFY pgrst, 'reload schema';
