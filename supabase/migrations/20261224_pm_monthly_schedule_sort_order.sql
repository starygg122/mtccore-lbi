-- ============================================================================
-- MTCCore LBI — Preventive Maintenance (PM): Jadwal Bulanan, Sort Order &
-- Full Frequency Support (Adaptasi CMMS MTC + Integrasi Master Aset)
-- Idempoten & aman dijalankan berulang di Supabase.
-- ============================================================================

BEGIN;

-- 1. Kolom sort_order permanen pada public.master_assets (disinkronkan dengan no_urut_pm)
ALTER TABLE public.master_assets
  ADD COLUMN IF NOT EXISTS sort_order integer;

-- Backfill sort_order dari no_urut_pm bila sudah ada, atau urutan lokasi+asset_code
UPDATE public.master_assets
SET sort_order = no_urut_pm
WHERE sort_order IS NULL
  AND no_urut_pm IS NOT NULL;

WITH ranked AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY COALESCE(lokasi, '')
      ORDER BY
        COALESCE(sort_order, no_urut_pm, 999999) ASC,
        asset_code ASC,
        asset_name ASC
    ) AS rn
  FROM public.master_assets
)
UPDATE public.master_assets a
SET
  sort_order = ranked.rn,
  no_urut_pm = COALESCE(a.no_urut_pm, ranked.rn)
FROM ranked
WHERE a.id = ranked.id
  AND a.sort_order IS NULL;

CREATE INDEX IF NOT EXISTS idx_master_assets_pm_sort
  ON public.master_assets (lokasi, sort_order NULLS LAST, no_urut_pm NULLS LAST, asset_code);

-- 2. Perluas CHECK constraint frekuensi pada public.pm_plans agar mendukung seluruh
--    frekuensi CMMS MTC (Harian, Mingguan, 2 Mingguan, Bulanan, 2 Bulanan, Triwulan/3 Bulanan, 6 Bulanan, Tahunan)
DO $$
DECLARE
  c_name text;
BEGIN
  FOR c_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.pm_plans'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%frekuensi%'
  LOOP
    EXECUTE format('ALTER TABLE public.pm_plans DROP CONSTRAINT %I', c_name);
  END LOOP;

  ALTER TABLE public.pm_plans
    ADD CONSTRAINT pm_plans_frekuensi_check
    CHECK (frekuensi IN (
      'Harian',
      'Mingguan',
      '2 Mingguan',
      'Bulanan',
      '2 Bulanan',
      'Triwulan',
      '3 Bulanan',
      '6 Bulanan',
      'Tahunan'
    ));
END $$;

-- Indeks tambahan untuk mempercepat query Jadwal Bulanan & Kartu PM
CREATE INDEX IF NOT EXISTS idx_pm_plans_lokasi_mesin
  ON public.pm_plans (lokasi, mesin);

CREATE INDEX IF NOT EXISTS idx_pm_histories_asset_tanggal
  ON public.pm_histories (asset_id, tanggal DESC);

CREATE INDEX IF NOT EXISTS idx_pm_histories_lokasi_mesin_tgl
  ON public.pm_histories (lokasi, mesin, tanggal DESC);

-- 3. RPC Atomik Atur Urutan Mesin PM (Khusus Super Admin & Admin)
--    Menyimpan sort_order (dan menyinkronkan no_urut_pm) secara atomik dengan advisory lock + FOR UPDATE + audit_logs
CREATE OR REPLACE FUNCTION public.rpc_reorder_pm_assets(
  p_items jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor record;
  v_item jsonb;
  v_asset_id uuid;
  v_sort_order integer;
  v_updated integer := 0;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin atau Admin yang dapat mengatur urutan mesin PM.';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Daftar urutan mesin tidak boleh kosong.';
  END IF;

  IF jsonb_array_length(p_items) > 1000 THEN
    RAISE EXCEPTION 'Jumlah baris reorder melebihi batas maksimum (1000).';
  END IF;

  SELECT id, username, full_name
  INTO v_actor
  FROM public.users
  WHERE auth_user_id = auth.uid()
  LIMIT 1;

  PERFORM pg_advisory_xact_lock(hashtext('pm_asset_reorder_lock'));

  -- Kunci seluruh baris master_assets yang terlibat agar bebas race condition
  PERFORM id
  FROM public.master_assets
  WHERE id IN (
    SELECT (elem->>'id')::uuid
    FROM jsonb_array_elements(p_items) AS elem
    WHERE elem ? 'id'
      AND (elem->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  )
  FOR UPDATE;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    IF NOT (v_item ? 'id') OR NOT (v_item ? 'sort_order') THEN
      CONTINUE;
    END IF;

    IF NOT ((v_item->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN
      RAISE EXCEPTION 'Format UUID mesin tidak valid pada daftar urutan.';
    END IF;

    IF NOT ((v_item->>'sort_order') ~ '^\d+$') THEN
      RAISE EXCEPTION 'Nilai sort_order harus berupa bilangan bulat positif.';
    END IF;

    v_asset_id := (v_item->>'id')::uuid;
    v_sort_order := GREATEST(1, (v_item->>'sort_order')::integer);

    UPDATE public.master_assets
    SET
      sort_order = v_sort_order,
      no_urut_pm = v_sort_order,
      updated_at = now()
    WHERE id = v_asset_id;

    IF FOUND THEN
      v_updated := v_updated + 1;
    END IF;
  END LOOP;

  INSERT INTO public.audit_logs (
    user_id,
    username,
    aksi,
    modul,
    table_name,
    detail,
    new_data
  ) VALUES (
    v_actor.id,
    COALESCE(v_actor.username, 'admin'),
    'REORDER_PM_ASSETS',
    'PM',
    'master_assets',
    format('Memperbarui urutan PM untuk %s mesin', v_updated),
    jsonb_build_object('updated_count', v_updated)
  );

  RETURN jsonb_build_object(
    'updated_count', v_updated
  );
END $$;

REVOKE ALL ON FUNCTION public.rpc_reorder_pm_assets(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_reorder_pm_assets(jsonb) TO authenticated;

COMMIT;
