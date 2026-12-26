-- ============================================================================
-- MTCCore LBI — Standardisasi Master Frekuensi PM (SSOT + 4 Bulanan)
-- - Memperluas CHECK constraint `pm_plans` & `pm_checklist_templates` agar
--   mendukung penuh 9 frekuensi standar (+ alias legacy Triwulan).
-- - Memperbarui `public.fn_normalize_pm_frequency()` agar mengenali semua
--   variasi penulisan (`2_bulanan`, `4_bulanan`, `caturwulan`, `bimonthly`, dll.)
--   tanpa pernah mereset ke NULL atau menghilangkan data.
-- - Menyeragamkan baris legacy `Triwulan` pada `pm_plans` menjadi `3 Bulanan`
--   secara non-destruktif.
-- Idempoten & aman dijalankan berulang di Supabase.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Perbarui `public.fn_normalize_pm_frequency` (SSOT SQL Normalizer)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_normalize_pm_frequency(
  p_freq text,
  p_catatan text DEFAULT ''
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_candidate text := btrim(COALESCE(p_freq, ''));
  v_tag text[];
  v_low text;
BEGIN
  IF COALESCE(p_catatan, '') <> '' THEN
    v_tag := regexp_match(p_catatan, '\[Frek asli:\s*([^\]]+)\]', 'i');
    IF v_tag IS NOT NULL AND btrim(COALESCE(v_tag[1], '')) <> '' THEN
      IF v_candidate = '' OR lower(v_candidate) IN ('triwulan', 'bulanan') THEN
        v_candidate := btrim(v_tag[1]);
      END IF;
    END IF;
  END IF;

  -- Normalisasi underscore, tanda hubung, dan spasi ganda
  v_low := lower(btrim(regexp_replace(regexp_replace(v_candidate, '[_-]+', ' ', 'g'), '\s+', ' ', 'g')));

  IF v_low = '' THEN
    RETURN 'Bulanan';
  ELSIF v_low IN ('harian', 'daily', '1d', '1 hari', 'setiap hari', 'tiap hari')
        OR v_low LIKE '%harian%' THEN
    RETURN 'Harian';
  ELSIF v_low IN ('2 mingguan', '2 minggu', 'dua mingguan', 'biweekly', 'bi weekly', 'fortnightly', '2w', '14 hari')
        OR v_low LIKE '%2 minggu%' OR v_low LIKE '%dua minggu%' THEN
    RETURN '2 Mingguan';
  ELSIF v_low IN ('mingguan', 'weekly', '1w', '1 minggu', '7 hari')
        OR v_low LIKE '%minggu%' THEN
    RETURN 'Mingguan';
  ELSIF v_low IN ('2 bulanan', '2 bulan', 'dua bulanan', 'bimonthly', 'bi monthly', '2m')
        OR v_low LIKE '%2 bulan%' OR v_low LIKE '%dua bulan%' OR v_low LIKE '%bimonth%' THEN
    RETURN '2 Bulanan';
  ELSIF v_low IN ('3 bulanan', '3 bulan', 'tiga bulanan', 'triwulan', 'triwulanan', 'quarterly', 'quarter', 'kuartal', '3m')
        OR v_low LIKE '%3 bulan%' OR v_low LIKE '%triwulan%' OR v_low LIKE '%quarter%' OR v_low LIKE '%kuartal%' THEN
    RETURN '3 Bulanan';
  ELSIF v_low IN ('4 bulanan', '4 bulan', 'empat bulanan', 'caturwulan', 'quadrimonthly', '4m')
        OR v_low LIKE '%4 bulan%' OR v_low LIKE '%empat bulan%' OR v_low LIKE '%caturwulan%' THEN
    RETURN '4 Bulanan';
  ELSIF v_low IN ('6 bulanan', '6 bulan', 'enam bulanan', 'semester', 'semesteran', 'semiannual', 'semi annual', '6m')
        OR v_low LIKE '%6 bulan%' OR v_low LIKE '%enam bulan%' OR v_low LIKE '%semester%' OR v_low LIKE '%semiannual%' THEN
    RETURN '6 Bulanan';
  ELSIF v_low IN ('tahunan', 'yearly', 'annual', 'annually', '1 tahun', '12 bulan', '12 bulanan', '1y')
        OR v_low LIKE '%tahun%' OR v_low LIKE '%12 bulan%' OR v_low LIKE '%annual%' OR v_low LIKE '%yearly%' THEN
    RETURN 'Tahunan';
  ELSIF v_low IN ('bulanan', '1 bulan', 'monthly', '1m') THEN
    RETURN 'Bulanan';
  ELSE
    RETURN 'Bulanan';
  END IF;
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. Perluas CHECK constraint frekuensi pada `public.pm_plans` (+ '4 Bulanan')
-- ----------------------------------------------------------------------------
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
      '4 Bulanan',
      '6 Bulanan',
      'Tahunan'
    ));
END $$;

-- ----------------------------------------------------------------------------
-- 3. Perluas CHECK constraint frekuensi pada `public.pm_checklist_templates` (+ '4 Bulanan')
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  c_name text;
BEGIN
  FOR c_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.pm_checklist_templates'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%frekuensi%'
  LOOP
    EXECUTE format('ALTER TABLE public.pm_checklist_templates DROP CONSTRAINT %I', c_name);
  END LOOP;

  ALTER TABLE public.pm_checklist_templates
    ADD CONSTRAINT pm_checklist_templates_frekuensi_check
    CHECK (frekuensi IN (
      'Harian',
      'Mingguan',
      '2 Mingguan',
      'Bulanan',
      '2 Bulanan',
      'Triwulan',
      '3 Bulanan',
      '4 Bulanan',
      '6 Bulanan',
      'Tahunan'
    ));
END $$;

-- ----------------------------------------------------------------------------
-- 4. Seragamkan data legacy `Triwulan` pada `public.pm_plans` & `pm_checklist_templates`
--    ke label kanonik `3 Bulanan` (non-destruktif, membersihkan tag [Frek asli: ...])
-- ----------------------------------------------------------------------------
UPDATE public.pm_plans
SET
  frekuensi = public.fn_normalize_pm_frequency(frekuensi, catatan),
  catatan = btrim(regexp_replace(COALESCE(catatan, ''), '\[Frek asli:\s*[^\]]+\]\s*', '', 'gi')),
  updated_at = now()
WHERE frekuensi = 'Triwulan'
   OR COALESCE(catatan, '') ~* '\[Frek asli:\s*[^\]]+\]';

UPDATE public.pm_checklist_templates
SET
  frekuensi = public.fn_normalize_pm_frequency(frekuensi, ''),
  updated_at = now()
WHERE frekuensi = 'Triwulan';

REVOKE ALL ON FUNCTION public.fn_normalize_pm_frequency(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_normalize_pm_frequency(text, text) TO anon, authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';
