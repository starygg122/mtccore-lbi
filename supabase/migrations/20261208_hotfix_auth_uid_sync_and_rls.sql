-- ============================================================================
-- MTCCore LBI — HOTFIX: Sinkronisasi `auth_user_id` & Fallback JWT Email pada RLS
-- Mengatasi gagal simpan (RLS 42501 / "Akses ditolak") saat `auth_user_id` belum
-- tertaut ke `auth.users.id`.
-- Idempoten & aman dijalankan berulang di Supabase SQL Editor.
-- ============================================================================

BEGIN;

-- 1. Sinkronkan `public.users.auth_user_id` terhadap `auth.users.id` berdasarkan email `<username>@mtccore.lbi`
UPDATE public.users u
SET auth_user_id = au.id
FROM auth.users au
WHERE lower(au.email) = lower(trim(u.username)) || '@mtccore.lbi'
  AND u.auth_user_id IS DISTINCT FROM au.id;

-- 2. Perbarui `current_app_user_role()` & `current_app_user_approval_dept()` agar konsisten dengan `get_my_profile()`
CREATE OR REPLACE FUNCTION public.current_app_user_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT u.role
  FROM public.users u
  WHERE u.is_active = true
    AND (
      u.auth_user_id = auth.uid()
      OR (
        auth.uid() IS NOT NULL
        AND lower(u.username) = split_part(lower(COALESCE(auth.jwt() ->> 'email', '')), '@', 1)
      )
    )
  ORDER BY (u.auth_user_id = auth.uid()) DESC
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.current_app_user_approval_dept()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(u.approval_department, 'Global')
  FROM public.users u
  WHERE u.is_active = true
    AND (
      u.auth_user_id = auth.uid()
      OR (
        auth.uid() IS NOT NULL
        AND lower(u.username) = split_part(lower(COALESCE(auth.jwt() ->> 'email', '')), '@', 1)
      )
    )
  ORDER BY (u.auth_user_id = auth.uid()) DESC
  LIMIT 1;
$$;

-- 3. Grant hak akses tabel & sequence schema public ke role `authenticated`
--    (wajib untuk tabel yang dibuat lewat SQL Editor; tetap diproteksi ketat oleh RLS!)
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO authenticated;

-- Pastikan kolom sensitif `password` pada `public.users` tetap dicabut dari anon & authenticated
REVOKE SELECT (password) ON public.users FROM anon, authenticated;
REVOKE INSERT (password) ON public.users FROM anon, authenticated;
REVOKE UPDATE (password) ON public.users FROM anon, authenticated;

COMMIT;
