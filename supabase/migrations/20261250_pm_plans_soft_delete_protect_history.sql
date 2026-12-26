-- ============================================================================
-- Migration: 20261250_pm_plans_soft_delete_protect_history.sql
-- Tujuan:
--   1. Terapkan Soft Delete pada `public.pm_plans` (`is_deleted`, `deleted_at`,
--      `deleted_by`, `deleted_by_name`) agar penghapusan Program Plan PM TIDAK
--      PERNAH menghapus atau merusak referensi `plan_id` di `public.pm_histories`.
--   2. Kunci invariant: plan berstatus `is_deleted = true` wajib `is_active = false`
--      sehingga seluruh RPC & jadwal bulanan otomatis menyembunyikannya.
--   3. Defense-in-depth FK: pastikan relasi `plan_id` di `pm_histories` dan
--      `pm_schedule_revisions` tetap `ON DELETE SET NULL` (bukan CASCADE),
--      tambahkan snapshot `plan_code` pada `pm_histories` + backfill + trigger.
--   4. Perketat RLS `pm_plans`: hilangkan izin client direct `DELETE` agar
--      penghapusan plan selalu melewati `rpc_soft_delete_pm_plan` (audit + lock).
-- ============================================================================

-- 1. Kolom Soft Delete pada public.pm_plans
ALTER TABLE public.pm_plans
  ADD COLUMN IF NOT EXISTS is_deleted boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS deleted_by uuid NULL REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS deleted_by_name text NOT NULL DEFAULT '';

-- Pastikan data yang sudah ada konsisten
UPDATE public.pm_plans
SET is_active = false
WHERE is_deleted = true AND is_active = true;

-- Invariant: plan yang sudah soft-deleted tidak boleh berstatus is_active = true
ALTER TABLE public.pm_plans
  DROP CONSTRAINT IF EXISTS pm_plans_deleted_not_active_check;

ALTER TABLE public.pm_plans
  ADD CONSTRAINT pm_plans_deleted_not_active_check
  CHECK (NOT (is_deleted = true AND is_active = true));

-- Indeks untuk query plan aktif/non-deleted yang cepat
CREATE INDEX IF NOT EXISTS idx_pm_plans_not_deleted
  ON public.pm_plans (is_deleted, is_active, lokasi, mesin);

-- 2. Defense-in-depth: Pastikan FK plan_id pada pm_histories & pm_schedule_revisions
--    WAJIB ON DELETE SET NULL (tidak boleh ON DELETE CASCADE)
DO $$
DECLARE
  v_deltype "char";
BEGIN
  SELECT c.confdeltype INTO v_deltype
  FROM pg_constraint c
  JOIN pg_class t ON t.oid = c.conrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname = 'public'
    AND t.relname = 'pm_histories'
    AND c.conname = 'pm_histories_plan_id_fkey'
    AND c.contype = 'f';

  -- 'n' = SET NULL. Jika berbeda (mis. 'c' CASCADE / 'r' RESTRICT / tidak ada), perbaiki segera.
  IF v_deltype IS DISTINCT FROM 'n' THEN
    ALTER TABLE public.pm_histories
      DROP CONSTRAINT IF EXISTS pm_histories_plan_id_fkey;
    ALTER TABLE public.pm_histories
      ADD CONSTRAINT pm_histories_plan_id_fkey
      FOREIGN KEY (plan_id) REFERENCES public.pm_plans(id) ON DELETE SET NULL;
  END IF;

  SELECT c.confdeltype INTO v_deltype
  FROM pg_constraint c
  JOIN pg_class t ON t.oid = c.conrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname = 'public'
    AND t.relname = 'pm_schedule_revisions'
    AND c.conname = 'pm_schedule_revisions_plan_id_fkey'
    AND c.contype = 'f';

  IF v_deltype IS DISTINCT FROM 'n' THEN
    ALTER TABLE public.pm_schedule_revisions
      DROP CONSTRAINT IF EXISTS pm_schedule_revisions_plan_id_fkey;
    ALTER TABLE public.pm_schedule_revisions
      ADD CONSTRAINT pm_schedule_revisions_plan_id_fkey
      FOREIGN KEY (plan_id) REFERENCES public.pm_plans(id) ON DELETE SET NULL;
  END IF;
END $$;

-- 3. Snapshot plan_code pada public.pm_histories (defense-in-depth bila suatu saat plan_id null)
ALTER TABLE public.pm_histories
  ADD COLUMN IF NOT EXISTS plan_code text NOT NULL DEFAULT '';

-- Backfill plan_code untuk seluruh history lama yang sudah terhubung ke pm_plans
UPDATE public.pm_histories h
SET plan_code = p.plan_code
FROM public.pm_plans p
WHERE h.plan_id = p.id
  AND COALESCE(btrim(h.plan_code), '') = '';

-- Trigger otomatis mengisi snapshot plan_code saat INSERT/UPDATE pm_histories jika masih kosong
CREATE OR REPLACE FUNCTION public.fn_snapshot_pm_history_plan_code()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.plan_id IS NOT NULL AND COALESCE(btrim(NEW.plan_code), '') = '' THEN
    SELECT p.plan_code
    INTO NEW.plan_code
    FROM public.pm_plans p
    WHERE p.id = NEW.plan_id;
    NEW.plan_code := COALESCE(NEW.plan_code, '');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_snapshot_pm_history_plan_code ON public.pm_histories;
CREATE TRIGGER trg_snapshot_pm_history_plan_code
  BEFORE INSERT OR UPDATE OF plan_id ON public.pm_histories
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_snapshot_pm_history_plan_code();

-- 4. Perketat RLS public.pm_plans: izinkan INSERT/UPDATE bagi Admin/Super Admin,
--    blokir direct client hard-DELETE agar seluruh penghapusan lewat Soft Delete RPC
ALTER TABLE public.pm_plans ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pm_plans_write_admin ON public.pm_plans;
DROP POLICY IF EXISTS pm_plans_insert_admin ON public.pm_plans;
DROP POLICY IF EXISTS pm_plans_update_admin ON public.pm_plans;

CREATE POLICY pm_plans_insert_admin ON public.pm_plans
  FOR INSERT
  WITH CHECK (public.is_admin_or_super());

CREATE POLICY pm_plans_update_admin ON public.pm_plans
  FOR UPDATE
  USING (public.is_admin_or_super())
  WITH CHECK (public.is_admin_or_super());

-- 5. RPC Atomik Soft Delete Program Plan PM (History PM 100% UTUH & AMAN)
CREATE OR REPLACE FUNCTION public.rpc_soft_delete_pm_plan(
  p_plan_id uuid,
  p_reason text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_plan record;
  v_actor_id uuid := auth.uid();
  v_actor_name text := '';
  v_history_count integer := 0;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin atau Admin yang dapat menghapus Program Plan PM.';
  END IF;

  IF p_plan_id IS NULL THEN
    RAISE EXCEPTION 'ID Program Plan PM wajib diisi.';
  END IF;

  SELECT id, plan_code, asset_id, lokasi, mesin, frekuensi, catatan, is_deleted
  INTO v_plan
  FROM public.pm_plans
  WHERE id = p_plan_id
  FOR UPDATE;

  IF v_plan.id IS NULL THEN
    RAISE EXCEPTION 'Program Plan PM tidak ditemukan.';
  END IF;

  IF v_actor_id IS NOT NULL THEN
    SELECT COALESCE(NULLIF(btrim(full_name), ''), NULLIF(btrim(username), ''), '')
    INTO v_actor_name
    FROM public.users
    WHERE id = v_actor_id;
  END IF;
  v_actor_name := COALESCE(v_actor_name, 'Admin');

  -- Hitung riwayat PM yang terhubung (HANYA READ — TIDAK PERNAH menghapus/mengubah pm_histories)
  SELECT COUNT(*)::integer
  INTO v_history_count
  FROM public.pm_histories
  WHERE plan_id = p_plan_id;

  IF v_plan.is_deleted THEN
    RETURN jsonb_build_object(
      'deleted', true,
      'already_deleted', true,
      'plan_id', v_plan.id,
      'plan_code', v_plan.plan_code,
      'mesin', v_plan.mesin,
      'frekuensi', public.fn_normalize_pm_frequency(v_plan.frekuensi, v_plan.catatan),
      'preserved_history_count', v_history_count
    );
  END IF;

  UPDATE public.pm_plans
  SET is_deleted = true,
      is_active = false,
      deleted_at = now(),
      deleted_by = v_actor_id,
      deleted_by_name = v_actor_name,
      updated_at = now()
  WHERE id = p_plan_id;

  RETURN jsonb_build_object(
    'deleted', true,
    'already_deleted', false,
    'plan_id', v_plan.id,
    'plan_code', v_plan.plan_code,
    'mesin', v_plan.mesin,
    'frekuensi', public.fn_normalize_pm_frequency(v_plan.frekuensi, v_plan.catatan),
    'preserved_history_count', v_history_count,
    'reason', btrim(COALESCE(p_reason, ''))
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_soft_delete_pm_plan(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_soft_delete_pm_plan(uuid, text) TO authenticated;

-- Reload PostgREST schema cache
NOTIFY pgrst, 'reload schema';
