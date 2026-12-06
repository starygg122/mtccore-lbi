-- ============================================================================
-- MTCCore LBI — Smart Auto-Numbering & Master Data Identity System
-- Mencakup:
--   1. Engine Gap-Filling / Tail-Recalculate (`fn_find_smallest_missing_seq`)
--      dengan `pg_advisory_xact_lock` anti-bentrok konkurensi paralel.
--   2. Pemisahan penuh identitas Master Sparepart (`ITM-000001` + `[PREFIX]-001`)
--      dan Master Tools/Alat (`TLS-000001` + `[PREFIX]-001`) + validasi unik
--      `Kode SKU (ID Accurate)` (`UPPERCASE` + trim).
--   3. Tabel Induk `public.master_buildings` (`GDG-01`, `GDG-02`, ...) berisi
--      `LBI 1`, `LBI 2 - Mandu`, `LBI 2 - Seaweed`, `Non-Gedung / Outdoor`,
--      relasi `master_areas` (`ARE-01`), serta `master_rooms` (`RM-001`) yang
--      di-scope independen per Gedung (`UNIQUE (parent_building_id, room_code)`).
--   4. Auto-numbering Master Teknisi (`TEK-001`), Master Kategori (`CAT-01` +
--      validasi unik prefix 2–4 huruf kapital), Kategori Pekerjaan (`KPK-01`),
--      Master UOM (`UOM-01`), dan Master Vendor (`VND-0001`).
--   5. Master Equipment/Mesin (`master_assets`): `ID Sistem` otomatis (`AST-0001`)
--      + Prefix Equipment manual/tersimpan otomatis dengan nomor urut otomatis
--      gap-filling (`CH-01`, `ABF-02`, `BLR-01`, dst.).
--   6. Kolom relasi kompatibilitas `Area / Mesin` terstruktur pada
--      `master_spareparts` (`compatible_asset_ids`, `compatible_building_ids`,
--      `compatible_room_ids`) untuk integrasi cerdas di WO & Activity Logbook.
-- Idempoten & aman dijalankan berulang di Supabase SQL Editor.
-- ============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Core Helper Functions: Regex Escape & Smallest Missing Sequence (Gap-Fill)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_escape_regex(p_text text)
RETURNS text
LANGUAGE sql
IMMUTABLE
STRICT
SET search_path = public
AS $$
  SELECT regexp_replace(p_text, '([.\\+*?^$()\[\]{}|])', '\\\1', 'g');
$$;

CREATE OR REPLACE FUNCTION public.fn_find_smallest_missing_seq(p_used integer[])
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  WITH cleaned AS (
    SELECT DISTINCT n
    FROM unnest(COALESCE(p_used, ARRAY[]::integer[])) AS u(n)
    WHERE n IS NOT NULL AND n >= 1
  ),
  bounds AS (
    SELECT COALESCE(MAX(n), 0) AS max_n FROM cleaned
  )
  SELECT gs.seq
  FROM bounds b
  CROSS JOIN LATERAL generate_series(1, b.max_n + 1) AS gs(seq)
  LEFT JOIN cleaned c ON c.n = gs.seq
  WHERE c.n IS NULL
  ORDER BY gs.seq ASC
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.fn_format_autonum(
  p_prefix text,
  p_seq integer,
  p_pad integer DEFAULT 3
)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT upper(trim(COALESCE(p_prefix, '')))
    || '-'
    || lpad(GREATEST(1, COALESCE(p_seq, 1))::text, GREATEST(COALESCE(p_pad, 1), length(GREATEST(1, COALESCE(p_seq, 1))::text)), '0');
$$;

-- ----------------------------------------------------------------------------
-- 2. Master Gedung (`public.master_buildings`) + Relasi `master_areas` & `master_rooms`
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.master_buildings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  building_code text NOT NULL UNIQUE,
  building_name text NOT NULL UNIQUE,
  facility_group text NOT NULL DEFAULT 'LBI 1'
    CHECK (facility_group IN ('LBI 1', 'LBI 2', 'Non-Gedung')),
  description text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 1,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_master_buildings_sort
  ON public.master_buildings (sort_order, building_code);

INSERT INTO public.master_buildings (building_code, building_name, facility_group, description, sort_order, is_active)
VALUES
  ('GDG-01', 'LBI 1',                'LBI 1',      'Gedung Utama Fasilitas LBI 1',              1, true),
  ('GDG-02', 'LBI 2 - Mandu',        'LBI 2',      'Gedung Produksi & Utility LBI 2 Area Mandu', 2, true),
  ('GDG-03', 'LBI 2 - Seaweed',      'LBI 2',      'Gedung Produksi & Utility LBI 2 Seaweed',    3, true),
  ('GDG-04', 'Non-Gedung / Outdoor', 'Non-Gedung', 'Area Luar Gedung, Halaman, WWTP & Sumur',    4, true)
ON CONFLICT (building_name) DO NOTHING;

ALTER TABLE public.master_buildings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "master_buildings_select_auth" ON public.master_buildings;
DROP POLICY IF EXISTS "master_buildings_insert_admin" ON public.master_buildings;
DROP POLICY IF EXISTS "master_buildings_update_admin" ON public.master_buildings;
DROP POLICY IF EXISTS "master_buildings_delete_admin" ON public.master_buildings;

CREATE POLICY "master_buildings_select_auth"
  ON public.master_buildings FOR SELECT TO authenticated
  USING (public.is_authenticated_active());

CREATE POLICY "master_buildings_insert_admin"
  ON public.master_buildings FOR INSERT TO authenticated
  WITH CHECK (public.is_admin_or_super());

CREATE POLICY "master_buildings_update_admin"
  ON public.master_buildings FOR UPDATE TO authenticated
  USING (public.is_admin_or_super())
  WITH CHECK (public.is_admin_or_super());

CREATE POLICY "master_buildings_delete_admin"
  ON public.master_buildings FOR DELETE TO authenticated
  USING (public.is_admin_or_super());

DROP TRIGGER IF EXISTS trg_audit_master_buildings ON public.master_buildings;
CREATE TRIGGER trg_audit_master_buildings
  AFTER INSERT OR UPDATE OR DELETE ON public.master_buildings
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_changes();

-- Perluas `public.master_areas`: relasi `building_id` + `system_code` (`ARE-01`, ...)
ALTER TABLE public.master_areas
  ADD COLUMN IF NOT EXISTS building_id uuid REFERENCES public.master_buildings(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS system_code text;

-- Longgarkan constraint `gedung` pada `master_areas` agar menerima nama gedung baru dari `master_buildings`
DO $$
DECLARE
  c_name text;
BEGIN
  FOR c_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.master_areas'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%gedung%'
  LOOP
    EXECUTE format('ALTER TABLE public.master_areas DROP CONSTRAINT %I', c_name);
  END LOOP;

  ALTER TABLE public.master_areas
    ADD CONSTRAINT master_areas_gedung_nonempty_check
    CHECK (length(trim(gedung)) > 0);
END $$;

-- Hubungkan baris `master_areas` eksisting ke `master_buildings`
UPDATE public.master_areas ma
SET building_id = mb.id
FROM public.master_buildings mb
WHERE ma.building_id IS NULL
  AND (
    (ma.gedung = 'LBI 1' AND mb.building_name = 'LBI 1')
    OR (ma.gedung = 'LBI 2' AND mb.building_name = 'LBI 2 - Mandu')
    OR (ma.gedung LIKE 'LBI 2 - Seaweed%' AND mb.building_name = 'LBI 2 - Seaweed')
    OR (ma.gedung LIKE 'LBI 2 - Mandu%' AND mb.building_name = 'LBI 2 - Mandu')
    OR (ma.gedung LIKE 'Non-Gedung%' AND mb.building_name = 'Non-Gedung / Outdoor')
  );

-- Fallback jika masih ada `building_id` NULL
UPDATE public.master_areas
SET building_id = (SELECT id FROM public.master_buildings ORDER BY sort_order LIMIT 1)
WHERE building_id IS NULL;

-- Tambahkan area default untuk `LBI 2 - Seaweed` jika belum ada
INSERT INTO public.master_areas (area_code, system_code, building_id, gedung, area_name, sort_order, is_active)
SELECT 'ARE-09', 'ARE-09', mb.id, mb.building_name, 'Area Produksi Seaweed', 9, true
FROM public.master_buildings mb
WHERE mb.building_name = 'LBI 2 - Seaweed'
  AND NOT EXISTS (
    SELECT 1 FROM public.master_areas ma WHERE ma.building_id = mb.id
  )
ON CONFLICT (area_code) DO NOTHING;

WITH numbered_areas AS (
  SELECT id, row_number() OVER (ORDER BY sort_order, created_at, area_code) AS rn
  FROM public.master_areas
  WHERE system_code IS NULL OR trim(system_code) = ''
)
UPDATE public.master_areas ma
SET system_code = 'ARE-' || lpad(na.rn::text, 2, '0')
FROM numbered_areas na
WHERE ma.id = na.id;

CREATE UNIQUE INDEX IF NOT EXISTS uq_master_areas_system_code
  ON public.master_areas (system_code)
  WHERE system_code IS NOT NULL AND system_code <> '';

CREATE INDEX IF NOT EXISTS idx_master_areas_building
  ON public.master_areas (building_id, sort_order);

-- Perluas `public.master_rooms`: scope penomoran `RM-001` per Gedung (`parent_building_id`)
ALTER TABLE public.master_rooms
  ADD COLUMN IF NOT EXISTS parent_building_id uuid REFERENCES public.master_buildings(id) ON DELETE RESTRICT;

ALTER TABLE public.master_rooms
  ALTER COLUMN area_id DROP NOT NULL;

UPDATE public.master_rooms mr
SET parent_building_id = ma.building_id
FROM public.master_areas ma
WHERE mr.parent_building_id IS NULL
  AND mr.area_id = ma.id;

UPDATE public.master_rooms
SET parent_building_id = (SELECT id FROM public.master_buildings ORDER BY sort_order LIMIT 1)
WHERE parent_building_id IS NULL;

ALTER TABLE public.master_rooms
  ALTER COLUMN parent_building_id SET NOT NULL;

-- Hapus constraint UNIQUE global pada `room_code`, ganti dengan UNIQUE per Gedung (`parent_building_id, room_code`)
DO $$
DECLARE
  c_name text;
BEGIN
  FOR c_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.master_rooms'::regclass
      AND contype = 'u'
      AND pg_get_constraintdef(oid) ILIKE '%(room_code)%'
      AND pg_get_constraintdef(oid) NOT ILIKE '%parent_building_id%'
  LOOP
    EXECUTE format('ALTER TABLE public.master_rooms DROP CONSTRAINT %I', c_name);
  END LOOP;
END $$;

DROP INDEX IF EXISTS public.master_rooms_room_code_key;

CREATE UNIQUE INDEX IF NOT EXISTS uq_master_rooms_building_code
  ON public.master_rooms (parent_building_id, upper(trim(room_code)));

CREATE INDEX IF NOT EXISTS idx_master_rooms_building
  ON public.master_rooms (parent_building_id, room_code);

-- ----------------------------------------------------------------------------
-- 3. Master Kategori Sparepart/Tools (`public.sparepart_categories`)
--    - Rapikan 4 prefix seed duplikat yang belum dipakai part
--    - Sinkronkan kategori yang dipakai `master_spareparts`
--    - Tambahkan `category_code` (`CAT-01`, `CAT-02`, ...) + validasi unik 2-4 huruf
-- ----------------------------------------------------------------------------
ALTER TABLE public.sparepart_categories
  ADD COLUMN IF NOT EXISTS category_code text;

-- Rapikan 4 baris seed awal yang kembar prefix-nya & tidak dipakai oleh sparepart existing
UPDATE public.sparepart_categories
SET kode_prefix = 'SPM'
WHERE kategori = 'Sparepart Mesin'
  AND upper(trim(kode_prefix)) = 'FM'
  AND EXISTS (SELECT 1 FROM public.sparepart_categories WHERE kategori = 'Fast Moving');

UPDATE public.sparepart_categories
SET kode_prefix = 'TLP'
WHERE kategori = 'Tools & Perlengkapan'
  AND upper(trim(kode_prefix)) = 'TL'
  AND EXISTS (SELECT 1 FROM public.sparepart_categories WHERE kategori = 'Tools');

UPDATE public.sparepart_categories
SET kode_prefix = 'JSF'
WHERE kategori = 'Jasa / Fabrikasi'
  AND upper(trim(kode_prefix)) = 'JS'
  AND EXISTS (SELECT 1 FROM public.sparepart_categories WHERE kategori = 'Jasa');

UPDATE public.sparepart_categories
SET kode_prefix = 'PJS'
WHERE kategori = 'Project / Sumur'
  AND upper(trim(kode_prefix)) = 'PJ'
  AND EXISTS (SELECT 1 FROM public.sparepart_categories WHERE kategori = 'Project');

-- Pastikan kategori yang terpakai di `master_spareparts` memiliki entri prefix unik
INSERT INTO public.sparepart_categories (kategori, kode_prefix, lacak_stok, urut, is_active)
VALUES
  ('Mechanical', 'MCH', true, 11, true),
  ('Electrical', 'ELC', true, 12, true),
  ('Automation', 'AUT', true, 13, true),
  ('Alat Kerja MTC', 'ALT', true, 14, true)
ON CONFLICT (kategori) DO NOTHING;

-- Normalisasi huruf kapital & pastikan setiap `kode_prefix` 2-4 huruf unik bila masih ada kosong/duplikat tak terduga
UPDATE public.sparepart_categories
SET kode_prefix = upper(regexp_replace(trim(COALESCE(kode_prefix, '')), '[^A-Za-z]', '', 'g'));

WITH dup_cats AS (
  SELECT
    id,
    kode_prefix,
    row_number() OVER (PARTITION BY kode_prefix ORDER BY created_at, id) AS rn
  FROM public.sparepart_categories
)
UPDATE public.sparepart_categories sc
SET kode_prefix = left(dc.kode_prefix, 3) || chr(64 + dc.rn::integer)
FROM dup_cats dc
WHERE sc.id = dc.id AND dc.rn > 1;

WITH numbered_cats AS (
  SELECT id, row_number() OVER (ORDER BY urut, created_at, kategori) AS rn
  FROM public.sparepart_categories
  WHERE category_code IS NULL OR trim(category_code) = ''
)
UPDATE public.sparepart_categories sc
SET category_code = 'CAT-' || lpad(nc.rn::text, 2, '0')
FROM numbered_cats nc
WHERE sc.id = nc.id;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.sparepart_categories'::regclass
      AND conname = 'sparepart_categories_prefix_format_check'
  ) THEN
    ALTER TABLE public.sparepart_categories
      ADD CONSTRAINT sparepart_categories_prefix_format_check
      CHECK (kode_prefix ~ '^[A-Z]{2,4}$');
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_sparepart_categories_code
  ON public.sparepart_categories (category_code)
  WHERE category_code IS NOT NULL AND category_code <> '';

CREATE UNIQUE INDEX IF NOT EXISTS uq_sparepart_categories_prefix_upper
  ON public.sparepart_categories (upper(trim(kode_prefix)));

-- ----------------------------------------------------------------------------
-- 4. Master Sparepart (`public.master_spareparts`) & Master Tools (`public.tools_master`)
--    - Dipisahkan penuh: Sparepart memakai `ITM-000001`, Tools memakai `TLS-000001`
--    - Kolom kompatibilitas `Area / Mesin` terstruktur pada `master_spareparts`
--    - Validasi anti-duplikat `kode_sku_accurate` (`UPPERCASE` + trim)
-- ----------------------------------------------------------------------------
ALTER TABLE public.master_spareparts
  ADD COLUMN IF NOT EXISTS compatible_asset_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  ADD COLUMN IF NOT EXISTS compatible_building_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  ADD COLUMN IF NOT EXISTS compatible_room_ids uuid[] NOT NULL DEFAULT '{}'::uuid[];

UPDATE public.master_spareparts
SET kode_sku_accurate = upper(trim(COALESCE(kode_sku_accurate, '')))
WHERE kode_sku_accurate IS DISTINCT FROM upper(trim(COALESCE(kode_sku_accurate, '')));

-- Backfill `id_item` kosong pada `master_spareparts` bila ada
DO $$
DECLARE
  r record;
  v_seq integer;
BEGIN
  FOR r IN
    SELECT id FROM public.master_spareparts
    WHERE id_item IS NULL OR trim(id_item) = ''
    ORDER BY created_at, part_code
  LOOP
    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(id_item, '^ITM-(\d+)$'))[1]::integer
        FROM public.master_spareparts
        WHERE id_item ~ '^ITM-\d+$'
      )
    ) INTO v_seq;

    UPDATE public.master_spareparts
    SET id_item = public.fn_format_autonum('ITM', v_seq, 6)
    WHERE id = r.id;
  END LOOP;
END $$;

CREATE INDEX IF NOT EXISTS idx_master_spareparts_sku_upper
  ON public.master_spareparts (upper(trim(kode_sku_accurate)))
  WHERE trim(COALESCE(kode_sku_accurate, '')) <> '';

CREATE INDEX IF NOT EXISTS idx_master_spareparts_compat_assets
  ON public.master_spareparts USING gin (compatible_asset_ids);

-- Perluas `public.tools_master` (terpisah dari `master_spareparts`)
ALTER TABLE public.tools_master
  ADD COLUMN IF NOT EXISTS id_item text,
  ADD COLUMN IF NOT EXISTS kode_prefix text NOT NULL DEFAULT 'ALT',
  ADD COLUMN IF NOT EXISTS kode_sku_accurate text NOT NULL DEFAULT '';

UPDATE public.tools_master
SET
  kode_sku_accurate = upper(trim(COALESCE(kode_sku_accurate, ''))),
  kode_prefix = COALESCE(
    NULLIF(upper((regexp_match(kode_alat, '^([A-Za-z]{2,4})-\d+$'))[1]), ''),
    'ALT'
  );

DO $$
DECLARE
  r record;
  v_seq integer;
BEGIN
  FOR r IN
    SELECT id FROM public.tools_master
    WHERE id_item IS NULL OR trim(id_item) = ''
    ORDER BY created_at, kode_alat
  LOOP
    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(id_item, '^TLS-(\d+)$'))[1]::integer
        FROM public.tools_master
        WHERE id_item ~ '^TLS-\d+$'
      )
    ) INTO v_seq;

    UPDATE public.tools_master
    SET id_item = public.fn_format_autonum('TLS', v_seq, 6)
    WHERE id = r.id;
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_tools_master_id_item
  ON public.tools_master (id_item)
  WHERE id_item IS NOT NULL AND id_item <> '';

CREATE UNIQUE INDEX IF NOT EXISTS uq_tools_master_sku_upper
  ON public.tools_master (upper(trim(kode_sku_accurate)))
  WHERE trim(COALESCE(kode_sku_accurate, '')) <> '';

-- ----------------------------------------------------------------------------
-- 5. Master Teknisi (`TEK-001`), Equipment/Mesin (`AST-0001` + Prefix),
--    Kategori Pekerjaan (`KPK-01`), & UOM (`UOM-01`)
-- ----------------------------------------------------------------------------
ALTER TABLE public.technicians
  ADD COLUMN IF NOT EXISTS tech_code text;

DO $$
DECLARE
  r record;
  v_seq integer;
BEGIN
  FOR r IN
    SELECT id FROM public.technicians
    WHERE tech_code IS NULL OR trim(tech_code) = ''
    ORDER BY created_at, nama
  LOOP
    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(tech_code, '^TEK-(\d+)$'))[1]::integer
        FROM public.technicians
        WHERE tech_code ~ '^TEK-\d+$'
      )
    ) INTO v_seq;

    UPDATE public.technicians
    SET tech_code = public.fn_format_autonum('TEK', v_seq, 3)
    WHERE id = r.id;
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_technicians_tech_code
  ON public.technicians (tech_code)
  WHERE tech_code IS NOT NULL AND tech_code <> '';

-- Master Equipment / Mesin (`public.master_assets`)
ALTER TABLE public.master_assets
  ADD COLUMN IF NOT EXISTS system_code text,
  ADD COLUMN IF NOT EXISTS equipment_prefix text NOT NULL DEFAULT '';

UPDATE public.master_assets
SET
  asset_code = upper(trim(asset_code)),
  id_equipment = upper(trim(COALESCE(id_equipment, ''))),
  equipment_prefix = CASE
    WHEN trim(COALESCE(equipment_prefix, '')) <> '' THEN upper(trim(equipment_prefix))
    WHEN asset_code ~ '^.+-\d+$' THEN upper(regexp_replace(trim(asset_code), '-\d+$', ''))
    ELSE upper(trim(asset_code))
  END;

DO $$
DECLARE
  r record;
  v_seq integer;
BEGIN
  FOR r IN
    SELECT id FROM public.master_assets
    WHERE system_code IS NULL OR trim(system_code) = ''
    ORDER BY created_at, asset_code
  LOOP
    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(system_code, '^AST-(\d+)$'))[1]::integer
        FROM public.master_assets
        WHERE system_code ~ '^AST-\d+$'
      )
    ) INTO v_seq;

    UPDATE public.master_assets
    SET system_code = public.fn_format_autonum('AST', v_seq, 4)
    WHERE id = r.id;
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_master_assets_system_code
  ON public.master_assets (system_code)
  WHERE system_code IS NOT NULL AND system_code <> '';

CREATE UNIQUE INDEX IF NOT EXISTS uq_master_assets_code_upper_strict
  ON public.master_assets (upper(trim(asset_code)));

-- Kategori Pekerjaan (`asset_categories`) & Satuan (`uom_units`)
ALTER TABLE public.asset_categories
  ADD COLUMN IF NOT EXISTS category_code text;

WITH numbered_ac AS (
  SELECT id, row_number() OVER (ORDER BY created_at, pekerjaan) AS rn
  FROM public.asset_categories
  WHERE category_code IS NULL OR trim(category_code) = ''
)
UPDATE public.asset_categories ac
SET category_code = 'KPK-' || lpad(nac.rn::text, 2, '0')
FROM numbered_ac nac
WHERE ac.id = nac.id;

CREATE UNIQUE INDEX IF NOT EXISTS uq_asset_categories_code
  ON public.asset_categories (category_code)
  WHERE category_code IS NOT NULL AND category_code <> '';

ALTER TABLE public.uom_units
  ADD COLUMN IF NOT EXISTS uom_code text;

WITH numbered_uom AS (
  SELECT id, row_number() OVER (ORDER BY created_at, kode_satuan) AS rn
  FROM public.uom_units
  WHERE uom_code IS NULL OR trim(uom_code) = ''
)
UPDATE public.uom_units u
SET uom_code = 'UOM-' || lpad(nu.rn::text, 2, '0')
FROM numbered_uom nu
WHERE u.id = nu.id;

CREATE UNIQUE INDEX IF NOT EXISTS uq_uom_units_uom_code
  ON public.uom_units (uom_code)
  WHERE uom_code IS NOT NULL AND uom_code <> '';

-- ----------------------------------------------------------------------------
-- 6. Trigger Pengaman Fallback Auto-Number & Anti-Duplikat SKU (Untuk Impor/Direct Insert)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_guard_sparepart_sku_and_codes()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_dup_code text;
  v_seq integer;
  v_prefix text;
BEGIN
  NEW.kode_sku_accurate := upper(trim(COALESCE(NEW.kode_sku_accurate, '')));
  NEW.part_code := upper(trim(COALESCE(NEW.part_code, '')));

  IF NEW.kode_sku_accurate <> '' THEN
    IF TG_OP = 'INSERT' OR upper(trim(COALESCE(OLD.kode_sku_accurate, ''))) IS DISTINCT FROM NEW.kode_sku_accurate THEN
      SELECT part_code INTO v_dup_code
      FROM public.master_spareparts
      WHERE upper(trim(kode_sku_accurate)) = NEW.kode_sku_accurate
        AND (TG_OP = 'INSERT' OR id <> NEW.id)
      LIMIT 1;

      IF v_dup_code IS NOT NULL THEN
        RAISE EXCEPTION 'Kode SKU Accurate "%" sudah terdaftar pada Sparepart %.', NEW.kode_sku_accurate, v_dup_code;
      END IF;
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.id_item IS NULL OR trim(NEW.id_item) = '' THEN
      PERFORM pg_advisory_xact_lock(hashtext('autonum:sparepart:id_item'));
      SELECT public.fn_find_smallest_missing_seq(
        ARRAY(
          SELECT (regexp_match(id_item, '^ITM-(\d+)$'))[1]::integer
          FROM public.master_spareparts
          WHERE id_item ~ '^ITM-\d+$'
        )
      ) INTO v_seq;
      NEW.id_item := public.fn_format_autonum('ITM', v_seq, 6);
    END IF;

    IF NEW.part_code = '' THEN
      SELECT kode_prefix INTO v_prefix
      FROM public.sparepart_categories
      WHERE lower(trim(kategori)) = lower(trim(COALESCE(NEW.category, '')))
      LIMIT 1;
      v_prefix := COALESCE(NULLIF(upper(trim(v_prefix)), ''), 'SP');

      PERFORM pg_advisory_xact_lock(hashtext('autonum:sparepart:prefix:' || v_prefix));
      SELECT public.fn_find_smallest_missing_seq(
        ARRAY(
          SELECT (regexp_match(part_code, '^' || public.fn_escape_regex(v_prefix) || '-(\d+)$'))[1]::integer
          FROM public.master_spareparts
          WHERE part_code ~ ('^' || public.fn_escape_regex(v_prefix) || '-\d+$')
        )
      ) INTO v_seq;
      NEW.part_code := public.fn_format_autonum(v_prefix, v_seq, 3);
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_sparepart_sku_and_codes ON public.master_spareparts;
CREATE TRIGGER trg_guard_sparepart_sku_and_codes
  BEFORE INSERT OR UPDATE ON public.master_spareparts
  FOR EACH ROW EXECUTE FUNCTION public.fn_guard_sparepart_sku_and_codes();

CREATE OR REPLACE FUNCTION public.fn_auto_sparepart_category_code()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_seq integer;
BEGIN
  NEW.kode_prefix := upper(trim(COALESCE(NEW.kode_prefix, '')));
  IF NEW.category_code IS NULL OR trim(NEW.category_code) = '' THEN
    PERFORM pg_advisory_xact_lock(hashtext('autonum:sparepart_category'));
    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(category_code, '^CAT-(\d+)$'))[1]::integer
        FROM public.sparepart_categories
        WHERE category_code ~ '^CAT-\d+$'
      )
    ) INTO v_seq;
    NEW.category_code := public.fn_format_autonum('CAT', v_seq, 2);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_auto_sparepart_category_code ON public.sparepart_categories;
CREATE TRIGGER trg_auto_sparepart_category_code
  BEFORE INSERT ON public.sparepart_categories
  FOR EACH ROW EXECUTE FUNCTION public.fn_auto_sparepart_category_code();

-- ----------------------------------------------------------------------------
-- 7. RPC Realtime Preview Nomor Otomatis (`rpc_preview_master_autonumber`)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_preview_master_autonumber(
  p_entity text,
  p_scope text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_entity text := lower(trim(COALESCE(p_entity, '')));
  v_scope text := trim(COALESCE(p_scope, ''));
  v_prefix text;
  v_seq integer;
  v_seq2 integer;
  v_pad integer;
  v_building_id uuid;
BEGIN
  IF NOT public.is_authenticated_active() THEN
    RAISE EXCEPTION 'Akses ditolak: sesi login tidak aktif.';
  END IF;

  IF v_entity = 'sparepart' THEN
    -- Cari prefix dari `sparepart_categories` berdasarkan nama kategori atau prefix langsung
    SELECT sc.kode_prefix INTO v_prefix
    FROM public.sparepart_categories sc
    WHERE lower(trim(sc.kategori)) = lower(v_scope)
       OR upper(trim(sc.kode_prefix)) = upper(v_scope)
    ORDER BY CASE WHEN lower(trim(sc.kategori)) = lower(v_scope) THEN 0 ELSE 1 END
    LIMIT 1;

    v_prefix := COALESCE(NULLIF(upper(trim(v_prefix)), ''), NULLIF(upper(regexp_replace(v_scope, '[^A-Za-z]', '', 'g')), ''), 'SP');

    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(id_item, '^ITM-(\d+)$'))[1]::integer
        FROM public.master_spareparts
        WHERE id_item ~ '^ITM-\d+$'
      )
    ) INTO v_seq;

    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(part_code, '^' || public.fn_escape_regex(v_prefix) || '-(\d+)$'))[1]::integer
        FROM public.master_spareparts
        WHERE part_code ~ ('^' || public.fn_escape_regex(v_prefix) || '-\d+$')
      )
    ) INTO v_seq2;

    RETURN jsonb_build_object(
      'id_item', public.fn_format_autonum('ITM', v_seq, 6),
      'part_code', public.fn_format_autonum(v_prefix, v_seq2, 3),
      'prefix', v_prefix,
      'seq', v_seq2
    );

  ELSIF v_entity = 'tool' THEN
    SELECT sc.kode_prefix INTO v_prefix
    FROM public.sparepart_categories sc
    WHERE lower(trim(sc.kategori)) = lower(v_scope)
       OR upper(trim(sc.kode_prefix)) = upper(v_scope)
    ORDER BY CASE WHEN lower(trim(sc.kategori)) = lower(v_scope) THEN 0 ELSE 1 END
    LIMIT 1;

    v_prefix := COALESCE(NULLIF(upper(trim(v_prefix)), ''), NULLIF(upper(regexp_replace(v_scope, '[^A-Za-z]', '', 'g')), ''), 'ALT');

    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(id_item, '^TLS-(\d+)$'))[1]::integer
        FROM public.tools_master
        WHERE id_item ~ '^TLS-\d+$'
      )
    ) INTO v_seq;

    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(kode_alat, '^' || public.fn_escape_regex(v_prefix) || '-(\d+)$'))[1]::integer
        FROM public.tools_master
        WHERE kode_alat ~ ('^' || public.fn_escape_regex(v_prefix) || '-\d+$')
      )
    ) INTO v_seq2;

    RETURN jsonb_build_object(
      'id_item', public.fn_format_autonum('TLS', v_seq, 6),
      'kode_alat', public.fn_format_autonum(v_prefix, v_seq2, 3),
      'prefix', v_prefix,
      'seq', v_seq2
    );

  ELSIF v_entity = 'room' THEN
    IF v_scope = '' THEN
      RETURN jsonb_build_object('room_code', '');
    END IF;
    v_building_id := v_scope::uuid;

    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(room_code, '^RM-(\d+)$'))[1]::integer
        FROM public.master_rooms
        WHERE parent_building_id = v_building_id
          AND upper(trim(room_code)) ~ '^RM-\d+$'
      )
    ) INTO v_seq;

    RETURN jsonb_build_object(
      'room_code', public.fn_format_autonum('RM', v_seq, 3),
      'seq', v_seq
    );

  ELSIF v_entity = 'building' THEN
    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(building_code, '^GDG-(\d+)$'))[1]::integer
        FROM public.master_buildings
        WHERE building_code ~ '^GDG-\d+$'
      )
    ) INTO v_seq;

    RETURN jsonb_build_object(
      'building_code', public.fn_format_autonum('GDG', v_seq, 2),
      'seq', v_seq
    );

  ELSIF v_entity = 'area' THEN
    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(code_val, '^ARE-(\d+)$'))[1]::integer
        FROM (
          SELECT system_code AS code_val FROM public.master_areas WHERE system_code ~ '^ARE-\d+$'
          UNION
          SELECT area_code AS code_val FROM public.master_areas WHERE area_code ~ '^ARE-\d+$'
        ) u
      )
    ) INTO v_seq;

    RETURN jsonb_build_object(
      'area_code', public.fn_format_autonum('ARE', v_seq, 2),
      'seq', v_seq
    );

  ELSIF v_entity = 'technician' THEN
    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(tech_code, '^TEK-(\d+)$'))[1]::integer
        FROM public.technicians
        WHERE tech_code ~ '^TEK-\d+$'
      )
    ) INTO v_seq;

    RETURN jsonb_build_object(
      'tech_code', public.fn_format_autonum('TEK', v_seq, 3),
      'seq', v_seq
    );

  ELSIF v_entity = 'sparepart_category' THEN
    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(category_code, '^CAT-(\d+)$'))[1]::integer
        FROM public.sparepart_categories
        WHERE category_code ~ '^CAT-\d+$'
      )
    ) INTO v_seq;

    RETURN jsonb_build_object(
      'category_code', public.fn_format_autonum('CAT', v_seq, 2),
      'seq', v_seq
    );

  ELSIF v_entity = 'asset_category' THEN
    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(category_code, '^KPK-(\d+)$'))[1]::integer
        FROM public.asset_categories
        WHERE category_code ~ '^KPK-\d+$'
      )
    ) INTO v_seq;

    RETURN jsonb_build_object(
      'category_code', public.fn_format_autonum('KPK', v_seq, 2),
      'seq', v_seq
    );

  ELSIF v_entity = 'uom' THEN
    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(uom_code, '^UOM-(\d+)$'))[1]::integer
        FROM public.uom_units
        WHERE uom_code ~ '^UOM-\d+$'
      )
    ) INTO v_seq;

    RETURN jsonb_build_object(
      'uom_code', public.fn_format_autonum('UOM', v_seq, 2),
      'seq', v_seq
    );

  ELSIF v_entity = 'vendor' THEN
    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(vendor_code, '^VND-(\d+)$'))[1]::integer
        FROM public.vendors
        WHERE vendor_code ~ '^VND-\d+$'
      )
    ) INTO v_seq;

    RETURN jsonb_build_object(
      'vendor_code', public.fn_format_autonum('VND', v_seq, 4),
      'seq', v_seq
    );

  ELSIF v_entity = 'asset' THEN
    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(system_code, '^AST-(\d+)$'))[1]::integer
        FROM public.master_assets
        WHERE system_code ~ '^AST-\d+$'
      )
    ) INTO v_seq;

    v_prefix := upper(regexp_replace(trim(v_scope), '[-\s]+$', ''));
    v_prefix := regexp_replace(v_prefix, '[^A-Z0-9_-]', '', 'g');

    IF v_prefix = '' THEN
      RETURN jsonb_build_object(
        'system_code', public.fn_format_autonum('AST', v_seq, 4),
        'asset_code', '',
        'prefix', '',
        'seq', 1
      );
    END IF;

    -- Deteksi lebar digit prefix existing (mis. PM-001 = 3 digit, prefix baru CH / ABF / BLR = 2 digit)
    SELECT COALESCE(MAX(length((regexp_match(asset_code, '^' || public.fn_escape_regex(v_prefix) || '-(\d+)$'))[1])), 2)
    INTO v_pad
    FROM public.master_assets
    WHERE upper(trim(asset_code)) ~ ('^' || public.fn_escape_regex(v_prefix) || '-\d+$');

    v_pad := GREATEST(2, LEAST(v_pad, 4));

    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(upper(trim(asset_code)), '^' || public.fn_escape_regex(v_prefix) || '-(\d+)$'))[1]::integer
        FROM public.master_assets
        WHERE upper(trim(asset_code)) ~ ('^' || public.fn_escape_regex(v_prefix) || '-\d+$')
      )
    ) INTO v_seq2;

    RETURN jsonb_build_object(
      'system_code', public.fn_format_autonum('AST', v_seq, 4),
      'asset_code', public.fn_format_autonum(v_prefix, v_seq2, v_pad),
      'prefix', v_prefix,
      'seq', v_seq2,
      'pad', v_pad
    );

  ELSE
    RAISE EXCEPTION 'Tipe entitas auto-number tidak dikenali: %', p_entity;
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_preview_master_autonumber(text, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 8. Upgrade Atomic Save RPCs (Re-Check & Advisory Lock saat `Simpan`)
-- ----------------------------------------------------------------------------

-- 8A. Master Sparepart (`rpc_save_sparepart_with_uoms`)
CREATE OR REPLACE FUNCTION public.rpc_save_sparepart_with_uoms(
  p_sparepart jsonb,
  p_base_uom_id uuid,
  p_conversions jsonb DEFAULT '[]'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid := NULLIF(trim(COALESCE(p_sparepart ->> 'id', '')), '')::uuid;
  v_existing record;
  v_has_tx boolean := false;
  v_base_uom record;
  v_conv_count integer := 0;
  v_elem jsonb;
  v_conv_uom_id uuid;
  v_conv_factor numeric;
  v_level integer := 2;
  v_seen_uoms uuid[] := ARRAY[]::uuid[];
  v_category text := COALESCE(NULLIF(trim(COALESCE(p_sparepart ->> 'category', '')), ''), 'Sparepart');
  v_prefix text;
  v_id_item text;
  v_part_code text;
  v_part_name text := trim(COALESCE(p_sparepart ->> 'part_name', ''));
  v_sku_accurate text := upper(trim(COALESCE(p_sparepart ->> 'kode_sku_accurate', '')));
  v_dup_code text;
  v_seq_item integer;
  v_seq_cat integer;
  v_compat_assets uuid[] := ARRAY[]::uuid[];
  v_compat_buildings uuid[] := ARRAY[]::uuid[];
  v_compat_rooms uuid[] := ARRAY[]::uuid[];
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak: role Anda tidak diizinkan menyimpan Master Sparepart.';
  END IF;

  IF v_part_name = '' THEN
    RAISE EXCEPTION 'Nama sparepart wajib diisi.';
  END IF;

  SELECT id, kode_satuan INTO v_base_uom
  FROM public.uom_units
  WHERE id = p_base_uom_id;

  IF v_base_uom.id IS NULL THEN
    RAISE EXCEPTION 'Satuan Dasar (Base UOM) wajib dipilih dari daftar satuan aktif.';
  END IF;

  IF jsonb_typeof(COALESCE(p_conversions, '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'Format daftar konversi satuan tidak valid.';
  END IF;

  v_conv_count := jsonb_array_length(COALESCE(p_conversions, '[]'::jsonb));
  IF v_conv_count > 2 THEN
    RAISE EXCEPTION 'Maksimal 3 satuan per SKU (1 Satuan Dasar + 2 Satuan Konversi tambahan).';
  END IF;

  v_seen_uoms := ARRAY[v_base_uom.id];

  FOR v_elem IN SELECT * FROM jsonb_array_elements(COALESCE(p_conversions, '[]'::jsonb))
  LOOP
    v_conv_uom_id := NULLIF(trim(COALESCE(v_elem ->> 'uom_id', '')), '')::uuid;
    v_conv_factor := COALESCE((v_elem ->> 'conversion_factor')::numeric, 0);

    IF v_conv_uom_id IS NULL THEN
      RAISE EXCEPTION 'Setiap baris satuan tambahan wajib memilih satuan.';
    END IF;
    IF v_conv_factor <= 0 THEN
      RAISE EXCEPTION 'Nilai konversi satuan harus lebih besar dari 0.';
    END IF;
    IF v_conv_uom_id = ANY(v_seen_uoms) THEN
      RAISE EXCEPTION 'Terdapat duplikasi satuan dalam 1 SKU. Setiap satuan hanya boleh dipilih sekali.';
    END IF;

    v_seen_uoms := array_append(v_seen_uoms, v_conv_uom_id);
  END LOOP;

  -- Parse array UUID kompatibilitas Area / Mesin jika dikirim
  IF jsonb_typeof(p_sparepart -> 'compatible_asset_ids') = 'array' THEN
    SELECT COALESCE(array_agg(val::uuid), ARRAY[]::uuid[])
    INTO v_compat_assets
    FROM jsonb_array_elements_text(p_sparepart -> 'compatible_asset_ids') AS t(val)
    WHERE trim(val) <> '';
  END IF;

  IF jsonb_typeof(p_sparepart -> 'compatible_building_ids') = 'array' THEN
    SELECT COALESCE(array_agg(val::uuid), ARRAY[]::uuid[])
    INTO v_compat_buildings
    FROM jsonb_array_elements_text(p_sparepart -> 'compatible_building_ids') AS t(val)
    WHERE trim(val) <> '';
  END IF;

  IF jsonb_typeof(p_sparepart -> 'compatible_room_ids') = 'array' THEN
    SELECT COALESCE(array_agg(val::uuid), ARRAY[]::uuid[])
    INTO v_compat_rooms
    FROM jsonb_array_elements_text(p_sparepart -> 'compatible_room_ids') AS t(val)
    WHERE trim(val) <> '';
  END IF;

  IF v_id IS NULL THEN
    -- Validasi anti-duplikat SKU Accurate pada tambah item baru
    IF v_sku_accurate <> '' THEN
      SELECT part_code INTO v_dup_code
      FROM public.master_spareparts
      WHERE upper(trim(kode_sku_accurate)) = v_sku_accurate
      LIMIT 1;
      IF v_dup_code IS NOT NULL THEN
        RAISE EXCEPTION 'Kode SKU Accurate "%" sudah terdaftar pada Sparepart %.', v_sku_accurate, v_dup_code;
      END IF;
    END IF;

    -- Resolusi prefix kategori
    SELECT sc.kode_prefix INTO v_prefix
    FROM public.sparepart_categories sc
    WHERE lower(trim(sc.kategori)) = lower(v_category)
    LIMIT 1;
    v_prefix := COALESCE(NULLIF(upper(trim(v_prefix)), ''), 'SP');

    -- Lock & hitung otomatis `ID Item` (`ITM-000001`) + `Kode Barang` (`[PREFIX]-001`) dengan Gap-Filling
    PERFORM pg_advisory_xact_lock(hashtext('autonum:sparepart:id_item'));
    PERFORM pg_advisory_xact_lock(hashtext('autonum:sparepart:prefix:' || v_prefix));

    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(id_item, '^ITM-(\d+)$'))[1]::integer
        FROM public.master_spareparts
        WHERE id_item ~ '^ITM-\d+$'
      )
    ) INTO v_seq_item;

    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(part_code, '^' || public.fn_escape_regex(v_prefix) || '-(\d+)$'))[1]::integer
        FROM public.master_spareparts
        WHERE part_code ~ ('^' || public.fn_escape_regex(v_prefix) || '-\d+$')
      )
    ) INTO v_seq_cat;

    v_id_item := public.fn_format_autonum('ITM', v_seq_item, 6);
    v_part_code := public.fn_format_autonum(v_prefix, v_seq_cat, 3);

    INSERT INTO public.master_spareparts (
      id_item,
      part_code,
      kode_sku_accurate,
      part_name,
      category,
      jenis,
      base_uom_id,
      unit,
      merk_spek,
      current_stock,
      min_stock,
      stok_maksimal,
      unit_price,
      rack_location,
      area_mesin,
      compatible_asset_ids,
      compatible_building_ids,
      compatible_room_ids,
      lacak_stok,
      status,
      verifikasi,
      tgl_verifikasi,
      catatan,
      updated_at
    ) VALUES (
      v_id_item,
      v_part_code,
      v_sku_accurate,
      v_part_name,
      v_category,
      COALESCE(NULLIF(trim(COALESCE(p_sparepart ->> 'jenis', '')), ''), 'Sparepart'),
      v_base_uom.id,
      v_base_uom.kode_satuan,
      trim(COALESCE(p_sparepart ->> 'merk_spek', '')),
      GREATEST(0, COALESCE((p_sparepart ->> 'current_stock')::numeric, 0)),
      GREATEST(0, COALESCE((p_sparepart ->> 'min_stock')::numeric, 0)),
      GREATEST(0, COALESCE((p_sparepart ->> 'stok_maksimal')::numeric, 0)),
      GREATEST(0, COALESCE((p_sparepart ->> 'unit_price')::numeric, 0)),
      trim(COALESCE(p_sparepart ->> 'rack_location', '')),
      trim(COALESCE(p_sparepart ->> 'area_mesin', '')),
      v_compat_assets,
      v_compat_buildings,
      v_compat_rooms,
      COALESCE((p_sparepart ->> 'lacak_stok')::boolean, true),
      COALESCE(NULLIF(trim(COALESCE(p_sparepart ->> 'status', '')), ''), 'Aktif'),
      COALESCE(NULLIF(trim(COALESCE(p_sparepart ->> 'verifikasi', '')), ''), 'Belum'),
      NULLIF(trim(COALESCE(p_sparepart ->> 'tgl_verifikasi', '')), '')::date,
      trim(COALESCE(p_sparepart ->> 'catatan', '')),
      now()
    )
    RETURNING id INTO v_id;
  ELSE
    SELECT
      id,
      id_item,
      part_code,
      kode_sku_accurate,
      base_uom_id,
      current_stock,
      COALESCE(stok_reservasi, 0) AS stok_reservasi,
      compatible_asset_ids,
      compatible_building_ids,
      compatible_room_ids
    INTO v_existing
    FROM public.master_spareparts
    WHERE id = v_id
    FOR UPDATE;

    IF v_existing.id IS NULL THEN
      RAISE EXCEPTION 'Master sparepart tidak ditemukan.';
    END IF;

    -- Validasi anti-duplikat SKU jika SKU baru diisi atau diubah
    IF v_sku_accurate <> '' AND upper(trim(COALESCE(v_existing.kode_sku_accurate, ''))) IS DISTINCT FROM v_sku_accurate THEN
      SELECT part_code INTO v_dup_code
      FROM public.master_spareparts
      WHERE id <> v_id AND upper(trim(kode_sku_accurate)) = v_sku_accurate
      LIMIT 1;
      IF v_dup_code IS NOT NULL THEN
        RAISE EXCEPTION 'Kode SKU Accurate "%" sudah terdaftar pada Sparepart %.', v_sku_accurate, v_dup_code;
      END IF;
    END IF;

    IF v_existing.base_uom_id IS NOT NULL AND v_existing.base_uom_id IS DISTINCT FROM v_base_uom.id THEN
      SELECT EXISTS (
        SELECT 1 FROM public.sparepart_transactions WHERE sparepart_id = v_id
      ) INTO v_has_tx;

      IF COALESCE(v_existing.current_stock, 0) > 0 OR v_existing.stok_reservasi > 0 OR v_has_tx THEN
        RAISE EXCEPTION 'Satuan Dasar tidak dapat diganti langsung karena SKU sudah memiliki stok atau histori transaksi. Gunakan fitur "Ubah ke Satuan Lebih Kecil (Re-base)" agar saldo dan histori terkonversi otomatis.';
      END IF;
    END IF;

    -- Pertahankan `id_item` & `part_code` asli pada mode Edit agar stiker QR/Barcode fisik & histori WO tidak pernah rusak!
    v_id_item := v_existing.id_item;
    IF v_id_item IS NULL OR trim(v_id_item) = '' THEN
      PERFORM pg_advisory_xact_lock(hashtext('autonum:sparepart:id_item'));
      SELECT public.fn_find_smallest_missing_seq(
        ARRAY(
          SELECT (regexp_match(id_item, '^ITM-(\d+)$'))[1]::integer
          FROM public.master_spareparts
          WHERE id_item ~ '^ITM-\d+$'
        )
      ) INTO v_seq_item;
      v_id_item := public.fn_format_autonum('ITM', v_seq_item, 6);
    END IF;

    DELETE FROM public.sparepart_uom_conversions WHERE sparepart_id = v_id;

    UPDATE public.master_spareparts
    SET
      id_item = v_id_item,
      -- part_code dikunci permanen pada row existing demi konsistensi stiker QR
      part_code = v_existing.part_code,
      kode_sku_accurate = v_sku_accurate,
      part_name = v_part_name,
      category = v_category,
      jenis = COALESCE(NULLIF(trim(COALESCE(p_sparepart ->> 'jenis', '')), ''), jenis),
      base_uom_id = v_base_uom.id,
      unit = v_base_uom.kode_satuan,
      merk_spek = trim(COALESCE(p_sparepart ->> 'merk_spek', '')),
      current_stock = GREATEST(0, COALESCE((p_sparepart ->> 'current_stock')::numeric, current_stock)),
      min_stock = GREATEST(0, COALESCE((p_sparepart ->> 'min_stock')::numeric, min_stock)),
      stok_maksimal = GREATEST(0, COALESCE((p_sparepart ->> 'stok_maksimal')::numeric, stok_maksimal)),
      unit_price = GREATEST(0, COALESCE((p_sparepart ->> 'unit_price')::numeric, unit_price)),
      rack_location = trim(COALESCE(p_sparepart ->> 'rack_location', '')),
      area_mesin = trim(COALESCE(p_sparepart ->> 'area_mesin', '')),
      compatible_asset_ids = CASE WHEN p_sparepart ? 'compatible_asset_ids' THEN v_compat_assets ELSE v_existing.compatible_asset_ids END,
      compatible_building_ids = CASE WHEN p_sparepart ? 'compatible_building_ids' THEN v_compat_buildings ELSE v_existing.compatible_building_ids END,
      compatible_room_ids = CASE WHEN p_sparepart ? 'compatible_room_ids' THEN v_compat_rooms ELSE v_existing.compatible_room_ids END,
      lacak_stok = COALESCE((p_sparepart ->> 'lacak_stok')::boolean, lacak_stok),
      status = COALESCE(NULLIF(trim(COALESCE(p_sparepart ->> 'status', '')), ''), status),
      verifikasi = COALESCE(NULLIF(trim(COALESCE(p_sparepart ->> 'verifikasi', '')), ''), verifikasi),
      tgl_verifikasi = NULLIF(trim(COALESCE(p_sparepart ->> 'tgl_verifikasi', '')), '')::date,
      catatan = trim(COALESCE(p_sparepart ->> 'catatan', '')),
      updated_at = now()
    WHERE id = v_id;
  END IF;

  DELETE FROM public.sparepart_uom_conversions WHERE sparepart_id = v_id;

  v_level := 2;
  FOR v_elem IN SELECT * FROM jsonb_array_elements(COALESCE(p_conversions, '[]'::jsonb))
  LOOP
    INSERT INTO public.sparepart_uom_conversions (
      sparepart_id,
      uom_id,
      conversion_factor,
      level
    ) VALUES (
      v_id,
      (v_elem ->> 'uom_id')::uuid,
      (v_elem ->> 'conversion_factor')::numeric,
      v_level
    );
    v_level := v_level + 1;
  END LOOP;

  RETURN v_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_save_sparepart_with_uoms(jsonb, uuid, jsonb) TO authenticated;

-- 8B. Master Tools / Alat (`rpc_save_tool_master` & upgrade `rpc_create_tool_from_loan`)
CREATE OR REPLACE FUNCTION public.rpc_save_tool_master(p_tool jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid := NULLIF(trim(COALESCE(p_tool ->> 'id', '')), '')::uuid;
  v_user_id uuid := public.get_current_app_user_id();
  v_existing record;
  v_nama text := trim(COALESCE(p_tool ->> 'nama_alat', ''));
  v_kategori text := COALESCE(NULLIF(trim(COALESCE(p_tool ->> 'kategori', '')), ''), 'Alat Kerja MTC');
  v_prefix text;
  v_sku text := upper(trim(COALESCE(p_tool ->> 'kode_sku_accurate', '')));
  v_dup_code text;
  v_seq_item integer;
  v_seq_code integer;
  v_id_item text;
  v_kode_alat text;
  v_total integer := GREATEST(0, COALESCE((p_tool ->> 'jumlah_total')::integer, 1));
  v_avail integer := GREATEST(0, LEAST(v_total, COALESCE((p_tool ->> 'jumlah_tersedia')::integer, v_total)));
  v_kondisi text := COALESCE(NULLIF(trim(COALESCE(p_tool ->> 'kondisi', '')), ''), 'Baik');
  v_row public.tools_master;
BEGIN
  IF v_id IS NULL THEN
    IF NOT public.is_operational_role() THEN
      RAISE EXCEPTION 'Akses ditolak untuk menambahkan alat kerja baru.';
    END IF;
  ELSE
    IF NOT public.is_admin_or_super() THEN
      RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat mengubah Master Alat.';
    END IF;
  END IF;

  IF v_nama = '' THEN
    RAISE EXCEPTION 'Nama alat kerja wajib diisi.';
  END IF;

  IF v_kondisi NOT IN ('Baik', 'Perlu Perbaikan', 'Rusak') THEN
    v_kondisi := 'Baik';
  END IF;

  IF v_sku <> '' THEN
    SELECT kode_alat INTO v_dup_code
    FROM public.tools_master
    WHERE upper(trim(kode_sku_accurate)) = v_sku
      AND (v_id IS NULL OR id <> v_id)
    LIMIT 1;
    IF v_dup_code IS NOT NULL THEN
      RAISE EXCEPTION 'Kode SKU Accurate "%" sudah terdaftar pada Alat %.', v_sku, v_dup_code;
    END IF;
  END IF;

  SELECT sc.kode_prefix INTO v_prefix
  FROM public.sparepart_categories sc
  WHERE lower(trim(sc.kategori)) = lower(v_kategori)
     OR upper(trim(sc.kode_prefix)) = upper(trim(COALESCE(p_tool ->> 'kode_prefix', '')))
  ORDER BY CASE WHEN lower(trim(sc.kategori)) = lower(v_kategori) THEN 0 ELSE 1 END
  LIMIT 1;

  v_prefix := COALESCE(
    NULLIF(upper(trim(COALESCE(p_tool ->> 'kode_prefix', ''))), ''),
    NULLIF(upper(trim(v_prefix)), ''),
    'ALT'
  );
  v_prefix := COALESCE(NULLIF(regexp_replace(v_prefix, '[^A-Z]', '', 'g'), ''), 'ALT');

  IF v_id IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('autonum:tool:id_item'));
    PERFORM pg_advisory_xact_lock(hashtext('autonum:tool:prefix:' || v_prefix));

    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(id_item, '^TLS-(\d+)$'))[1]::integer
        FROM public.tools_master
        WHERE id_item ~ '^TLS-\d+$'
      )
    ) INTO v_seq_item;

    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(kode_alat, '^' || public.fn_escape_regex(v_prefix) || '-(\d+)$'))[1]::integer
        FROM public.tools_master
        WHERE kode_alat ~ ('^' || public.fn_escape_regex(v_prefix) || '-\d+$')
      )
    ) INTO v_seq_code;

    v_id_item := public.fn_format_autonum('TLS', v_seq_item, 6);
    v_kode_alat := public.fn_format_autonum(v_prefix, v_seq_code, 3);

    INSERT INTO public.tools_master (
      id_item,
      kode_alat,
      kode_prefix,
      kode_sku_accurate,
      nama_alat,
      kategori,
      lokasi_simpan,
      jumlah_total,
      jumlah_tersedia,
      kondisi,
      uom,
      specification,
      catatan,
      is_active,
      created_by,
      updated_at
    ) VALUES (
      v_id_item,
      v_kode_alat,
      v_prefix,
      v_sku,
      v_nama,
      v_kategori,
      COALESCE(NULLIF(trim(COALESCE(p_tool ->> 'lokasi_simpan', '')), ''), 'Workshop MTC'),
      v_total,
      v_avail,
      v_kondisi,
      COALESCE(NULLIF(trim(COALESCE(p_tool ->> 'uom', '')), ''), 'pcs'),
      trim(COALESCE(p_tool ->> 'specification', '')),
      trim(COALESCE(p_tool ->> 'catatan', '')),
      COALESCE((p_tool ->> 'is_active')::boolean, true),
      v_user_id,
      now()
    )
    RETURNING * INTO v_row;
  ELSE
    SELECT * INTO v_existing
    FROM public.tools_master
    WHERE id = v_id
    FOR UPDATE;

    IF v_existing.id IS NULL THEN
      RAISE EXCEPTION 'Data alat kerja tidak ditemukan.';
    END IF;

    UPDATE public.tools_master
    SET
      -- `id_item` dan `kode_alat` dikunci permanen agar histori pinjam & Activity Log aman
      kode_sku_accurate = v_sku,
      nama_alat = v_nama,
      kategori = v_kategori,
      lokasi_simpan = COALESCE(NULLIF(trim(COALESCE(p_tool ->> 'lokasi_simpan', '')), ''), lokasi_simpan),
      jumlah_total = v_total,
      jumlah_tersedia = v_avail,
      kondisi = v_kondisi,
      uom = COALESCE(NULLIF(trim(COALESCE(p_tool ->> 'uom', '')), ''), uom),
      specification = COALESCE(trim(p_tool ->> 'specification'), specification),
      catatan = trim(COALESCE(p_tool ->> 'catatan', '')),
      is_active = COALESCE((p_tool ->> 'is_active')::boolean, is_active),
      updated_at = now()
    WHERE id = v_id
    RETURNING * INTO v_row;
  END IF;

  RETURN to_jsonb(v_row);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_save_tool_master(jsonb) TO authenticated;

-- Sinkronkan `rpc_create_tool_from_loan` agar juga menghasilkan `TLS-XXXXXX` & `[PREFIX]-XXX` secara otomatis
CREATE OR REPLACE FUNCTION public.rpc_create_tool_from_loan(
  p_kode_alat text,
  p_nama_alat text,
  p_kategori text DEFAULT 'Alat Kerja MTC',
  p_lokasi_simpan text DEFAULT 'Workshop MTC',
  p_jumlah_total integer DEFAULT 1,
  p_kondisi text DEFAULT 'Baik',
  p_catatan text DEFAULT ''
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_res jsonb;
BEGIN
  v_res := public.rpc_save_tool_master(
    jsonb_build_object(
      'nama_alat', p_nama_alat,
      'kategori', COALESCE(NULLIF(trim(p_kategori), ''), 'Alat Kerja MTC'),
      'lokasi_simpan', COALESCE(NULLIF(trim(p_lokasi_simpan), ''), 'Workshop MTC'),
      'jumlah_total', GREATEST(1, COALESCE(p_jumlah_total, 1)),
      'jumlah_tersedia', GREATEST(1, COALESCE(p_jumlah_total, 1)),
      'kondisi', COALESCE(NULLIF(trim(p_kondisi), ''), 'Baik'),
      'catatan', COALESCE(p_catatan, '')
    )
  );
  RETURN (v_res ->> 'id')::uuid;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_create_tool_from_loan(text, text, text, text, integer, text, text) TO authenticated;

-- 8C. Master Gedung (`rpc_save_master_building` & `rpc_delete_master_building`)
CREATE OR REPLACE FUNCTION public.rpc_save_master_building(p_building jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid := NULLIF(trim(COALESCE(p_building ->> 'id', '')), '')::uuid;
  v_name text := trim(COALESCE(p_building ->> 'building_name', ''));
  v_group text := COALESCE(NULLIF(trim(COALESCE(p_building ->> 'facility_group', '')), ''), 'LBI 1');
  v_seq integer;
  v_code text;
  v_row public.master_buildings;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat mengelola Master Gedung.';
  END IF;

  IF v_name = '' THEN
    RAISE EXCEPTION 'Nama gedung wajib diisi.';
  END IF;

  IF v_group NOT IN ('LBI 1', 'LBI 2', 'Non-Gedung') THEN
    v_group := 'LBI 1';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.master_buildings
    WHERE lower(trim(building_name)) = lower(v_name)
      AND (v_id IS NULL OR id <> v_id)
  ) THEN
    RAISE EXCEPTION 'Nama gedung "%" sudah terdaftar.', v_name;
  END IF;

  IF v_id IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('autonum:building'));
    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(building_code, '^GDG-(\d+)$'))[1]::integer
        FROM public.master_buildings
        WHERE building_code ~ '^GDG-\d+$'
      )
    ) INTO v_seq;
    v_code := public.fn_format_autonum('GDG', v_seq, 2);

    INSERT INTO public.master_buildings (
      building_code, building_name, facility_group, description, sort_order, is_active, updated_at
    ) VALUES (
      v_code,
      v_name,
      v_group,
      trim(COALESCE(p_building ->> 'description', '')),
      COALESCE((p_building ->> 'sort_order')::integer, v_seq),
      COALESCE((p_building ->> 'is_active')::boolean, true),
      now()
    )
    RETURNING * INTO v_row;
  ELSE
    UPDATE public.master_buildings
    SET
      building_name = v_name,
      facility_group = v_group,
      description = trim(COALESCE(p_building ->> 'description', '')),
      sort_order = COALESCE((p_building ->> 'sort_order')::integer, sort_order),
      is_active = COALESCE((p_building ->> 'is_active')::boolean, is_active),
      updated_at = now()
    WHERE id = v_id
    RETURNING * INTO v_row;

    IF v_row.id IS NULL THEN
      RAISE EXCEPTION 'Data gedung tidak ditemukan.';
    END IF;

    -- Sinkronkan label `gedung` pada `master_areas` yang merujuk gedung ini
    UPDATE public.master_areas
    SET gedung = v_name, updated_at = now()
    WHERE building_id = v_id;
  END IF;

  RETURN to_jsonb(v_row);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_save_master_building(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.rpc_delete_master_building(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat menghapus Master Gedung.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.master_rooms WHERE parent_building_id = p_id) THEN
    RAISE EXCEPTION 'Gedung tidak dapat dihapus karena masih memiliki data Ruangan.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.master_areas WHERE building_id = p_id) THEN
    RAISE EXCEPTION 'Gedung tidak dapat dihapus karena masih memiliki data Area.';
  END IF;

  DELETE FROM public.master_buildings WHERE id = p_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_delete_master_building(uuid) TO authenticated;

-- 8D. Master Area (`rpc_save_master_area` & `rpc_delete_master_area`)
CREATE OR REPLACE FUNCTION public.rpc_save_master_area(p_area jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid := NULLIF(trim(COALESCE(p_area ->> 'id', '')), '')::uuid;
  v_building_id uuid := NULLIF(trim(COALESCE(p_area ->> 'building_id', '')), '')::uuid;
  v_building record;
  v_area_name text := trim(COALESCE(p_area ->> 'area_name', ''));
  v_seq integer;
  v_code text;
  v_row public.master_areas;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat mengelola Master Area.';
  END IF;

  IF v_area_name = '' THEN
    RAISE EXCEPTION 'Nama area wajib diisi.';
  END IF;

  IF v_building_id IS NOT NULL THEN
    SELECT * INTO v_building FROM public.master_buildings WHERE id = v_building_id;
  ELSE
    SELECT * INTO v_building
    FROM public.master_buildings
    WHERE lower(building_name) = lower(trim(COALESCE(p_area ->> 'gedung', 'LBI 1')))
    LIMIT 1;
  END IF;

  IF v_building.id IS NULL THEN
    RAISE EXCEPTION 'Gedung induk wajib dipilih terlebih dahulu.';
  END IF;

  IF v_id IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('autonum:area'));
    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(code_val, '^ARE-(\d+)$'))[1]::integer
        FROM (
          SELECT system_code AS code_val FROM public.master_areas WHERE system_code ~ '^ARE-\d+$'
          UNION
          SELECT area_code AS code_val FROM public.master_areas WHERE area_code ~ '^ARE-\d+$'
        ) u
      )
    ) INTO v_seq;
    v_code := public.fn_format_autonum('ARE', v_seq, 2);

    INSERT INTO public.master_areas (
      area_code, system_code, building_id, gedung, area_name, sort_order, is_active, updated_at
    ) VALUES (
      v_code,
      v_code,
      v_building.id,
      v_building.building_name,
      v_area_name,
      COALESCE((p_area ->> 'sort_order')::integer, v_seq),
      COALESCE((p_area ->> 'is_active')::boolean, true),
      now()
    )
    RETURNING * INTO v_row;
  ELSE
    UPDATE public.master_areas
    SET
      building_id = v_building.id,
      gedung = v_building.building_name,
      area_name = v_area_name,
      sort_order = COALESCE((p_area ->> 'sort_order')::integer, sort_order),
      is_active = COALESCE((p_area ->> 'is_active')::boolean, is_active),
      updated_at = now()
    WHERE id = v_id
    RETURNING * INTO v_row;

    IF v_row.id IS NULL THEN
      RAISE EXCEPTION 'Data area tidak ditemukan.';
    END IF;
  END IF;

  RETURN to_jsonb(v_row);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_save_master_area(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.rpc_delete_master_area(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat menghapus Master Area.';
  END IF;
  DELETE FROM public.master_areas WHERE id = p_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_delete_master_area(uuid) TO authenticated;

-- 8E. Master Ruangan Scoped per Gedung (`rpc_save_master_room` & `rpc_delete_master_room`)
CREATE OR REPLACE FUNCTION public.rpc_save_master_room(p_room jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid := NULLIF(trim(COALESCE(p_room ->> 'id', '')), '')::uuid;
  v_building_id uuid := NULLIF(trim(COALESCE(p_room ->> 'parent_building_id', '')), '')::uuid;
  v_area_id uuid := NULLIF(trim(COALESCE(p_room ->> 'area_id', '')), '')::uuid;
  v_room_name text := trim(COALESCE(p_room ->> 'room_name', ''));
  v_existing record;
  v_seq integer;
  v_code text;
  v_row public.master_rooms;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat mengelola Master Ruangan.';
  END IF;

  IF v_room_name = '' THEN
    RAISE EXCEPTION 'Nama ruangan wajib diisi.';
  END IF;

  -- Jika `parent_building_id` belum diisi namun `area_id` dikirim, tarik `building_id` dari `master_areas`
  IF v_building_id IS NULL AND v_area_id IS NOT NULL THEN
    SELECT building_id INTO v_building_id
    FROM public.master_areas
    WHERE id = v_area_id;
  END IF;

  IF v_building_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.master_buildings WHERE id = v_building_id) THEN
    RAISE EXCEPTION 'Gedung induk wajib dipilih terlebih dahulu.';
  END IF;

  -- Jika `area_id` diisi, pastikan area tersebut memang berada di gedung yang dipilih; jika kosong, isi area default gedung bila ada
  IF v_area_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.master_areas WHERE id = v_area_id AND building_id = v_building_id) THEN
      v_area_id := NULL;
    END IF;
  END IF;

  IF v_area_id IS NULL THEN
    SELECT id INTO v_area_id
    FROM public.master_areas
    WHERE building_id = v_building_id
    ORDER BY sort_order, created_at
    LIMIT 1;
  END IF;

  IF v_id IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('autonum:room:' || v_building_id::text));

    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(upper(trim(room_code)), '^RM-(\d+)$'))[1]::integer
        FROM public.master_rooms
        WHERE parent_building_id = v_building_id
          AND upper(trim(room_code)) ~ '^RM-\d+$'
      )
    ) INTO v_seq;

    v_code := public.fn_format_autonum('RM', v_seq, 3);

    INSERT INTO public.master_rooms (
      room_code, room_name, parent_building_id, area_id, is_active, updated_at
    ) VALUES (
      v_code,
      v_room_name,
      v_building_id,
      v_area_id,
      COALESCE((p_room ->> 'is_active')::boolean, true),
      now()
    )
    RETURNING * INTO v_row;
  ELSE
    SELECT * INTO v_existing
    FROM public.master_rooms
    WHERE id = v_id
    FOR UPDATE;

    IF v_existing.id IS NULL THEN
      RAISE EXCEPTION 'Data ruangan tidak ditemukan.';
    END IF;

    -- Jika Gedung dipindahkan ke gedung berbeda, hitung ulang `RM-XXX` di gedung tujuan agar bebas bentrok
    IF v_existing.parent_building_id IS DISTINCT FROM v_building_id THEN
      PERFORM pg_advisory_xact_lock(hashtext('autonum:room:' || v_building_id::text));
      SELECT public.fn_find_smallest_missing_seq(
        ARRAY(
          SELECT (regexp_match(upper(trim(room_code)), '^RM-(\d+)$'))[1]::integer
          FROM public.master_rooms
          WHERE parent_building_id = v_building_id
            AND upper(trim(room_code)) ~ '^RM-\d+$'
        )
      ) INTO v_seq;
      v_code := public.fn_format_autonum('RM', v_seq, 3);
    ELSE
      v_code := v_existing.room_code;
    END IF;

    UPDATE public.master_rooms
    SET
      room_code = v_code,
      room_name = v_room_name,
      parent_building_id = v_building_id,
      area_id = v_area_id,
      is_active = COALESCE((p_room ->> 'is_active')::boolean, is_active),
      updated_at = now()
    WHERE id = v_id
    RETURNING * INTO v_row;
  END IF;

  RETURN to_jsonb(v_row);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_save_master_room(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.rpc_delete_master_room(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat menghapus Master Ruangan.';
  END IF;
  DELETE FROM public.master_rooms WHERE id = p_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_delete_master_room(uuid) TO authenticated;

-- 8F. Master Teknisi (`rpc_save_technician`) — Auto `TEK-001` + Anti-Super-Admin
CREATE OR REPLACE FUNCTION public.rpc_save_technician(p_tech jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid := NULLIF(trim(COALESCE(p_tech ->> 'id', '')), '')::uuid;
  v_user_id uuid := NULLIF(trim(COALESCE(p_tech ->> 'user_id', '')), '')::uuid;
  v_nama text := trim(COALESCE(p_tech ->> 'nama', ''));
  v_role text;
  v_seq integer;
  v_code text;
  v_row public.technicians;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat mengelola Master Teknisi.';
  END IF;

  IF v_nama = '' THEN
    RAISE EXCEPTION 'Nama lengkap teknisi wajib diisi.';
  END IF;

  IF v_user_id IS NOT NULL THEN
    SELECT role INTO v_role FROM public.users WHERE id = v_user_id LIMIT 1;
    IF v_role IN ('super_admin', 'viewer') THEN
      RAISE EXCEPTION 'Akun ber-role % dilarang didaftarkan sebagai teknisi lapangan.', v_role;
    END IF;
  END IF;

  IF v_id IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('autonum:technician'));
    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(tech_code, '^TEK-(\d+)$'))[1]::integer
        FROM public.technicians
        WHERE tech_code ~ '^TEK-\d+$'
      )
    ) INTO v_seq;
    v_code := public.fn_format_autonum('TEK', v_seq, 3);

    INSERT INTO public.technicians (
      tech_code,
      user_id,
      nama,
      inisial,
      jabatan,
      nik,
      no_hp,
      divisi,
      shift_default,
      status_kepegawaian,
      tgl_awal,
      tgl_akhir,
      catatan,
      is_active,
      updated_at
    ) VALUES (
      v_code,
      v_user_id,
      v_nama,
      upper(trim(COALESCE(p_tech ->> 'inisial', ''))),
      COALESCE(NULLIF(trim(COALESCE(p_tech ->> 'jabatan', '')), ''), 'Teknisi MTC'),
      trim(COALESCE(p_tech ->> 'nik', '')),
      trim(COALESCE(p_tech ->> 'no_hp', '')),
      COALESCE(NULLIF(trim(COALESCE(p_tech ->> 'divisi', '')), ''), 'Maintenance'),
      NULLIF(trim(COALESCE(p_tech ->> 'shift_default', '')), '')::integer,
      COALESCE(NULLIF(trim(COALESCE(p_tech ->> 'status_kepegawaian', '')), ''), 'Tetap'),
      NULLIF(trim(COALESCE(p_tech ->> 'tgl_awal', '')), '')::date,
      NULLIF(trim(COALESCE(p_tech ->> 'tgl_akhir', '')), '')::date,
      trim(COALESCE(p_tech ->> 'catatan', '')),
      COALESCE((p_tech ->> 'is_active')::boolean, true),
      now()
    )
    RETURNING * INTO v_row;
  ELSE
    UPDATE public.technicians
    SET
      user_id = v_user_id,
      nama = v_nama,
      inisial = upper(trim(COALESCE(p_tech ->> 'inisial', ''))),
      jabatan = COALESCE(NULLIF(trim(COALESCE(p_tech ->> 'jabatan', '')), ''), jabatan),
      nik = trim(COALESCE(p_tech ->> 'nik', '')),
      no_hp = trim(COALESCE(p_tech ->> 'no_hp', '')),
      divisi = COALESCE(NULLIF(trim(COALESCE(p_tech ->> 'divisi', '')), ''), divisi),
      shift_default = NULLIF(trim(COALESCE(p_tech ->> 'shift_default', '')), '')::integer,
      status_kepegawaian = COALESCE(NULLIF(trim(COALESCE(p_tech ->> 'status_kepegawaian', '')), ''), status_kepegawaian),
      tgl_awal = NULLIF(trim(COALESCE(p_tech ->> 'tgl_awal', '')), '')::date,
      tgl_akhir = NULLIF(trim(COALESCE(p_tech ->> 'tgl_akhir', '')), '')::date,
      catatan = trim(COALESCE(p_tech ->> 'catatan', '')),
      is_active = COALESCE((p_tech ->> 'is_active')::boolean, is_active),
      updated_at = now()
    WHERE id = v_id
    RETURNING * INTO v_row;

    IF v_row.id IS NULL THEN
      RAISE EXCEPTION 'Profil teknisi tidak ditemukan.';
    END IF;
  END IF;

  RETURN to_jsonb(v_row);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_save_technician(jsonb) TO authenticated;

-- 8G. Master Kategori Sparepart/Tools (`rpc_save_sparepart_category`)
CREATE OR REPLACE FUNCTION public.rpc_save_sparepart_category(p_cat jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid := NULLIF(trim(COALESCE(p_cat ->> 'id', '')), '')::uuid;
  v_kategori text := trim(COALESCE(p_cat ->> 'kategori', ''));
  v_prefix text := upper(trim(COALESCE(p_cat ->> 'kode_prefix', '')));
  v_dup_kat text;
  v_seq integer;
  v_code text;
  v_row public.sparepart_categories;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat mengelola Master Kategori.';
  END IF;

  IF v_kategori = '' THEN
    RAISE EXCEPTION 'Nama kategori wajib diisi.';
  END IF;

  IF v_prefix !~ '^[A-Z]{2,4}$' THEN
    RAISE EXCEPTION 'Kode singkatan kategori wajib terdiri dari 2 sampai 4 huruf kapital (contoh: FM, EL, PN, UT).';
  END IF;

  SELECT kategori INTO v_dup_kat
  FROM public.sparepart_categories
  WHERE upper(trim(kode_prefix)) = v_prefix
    AND (v_id IS NULL OR id <> v_id)
  LIMIT 1;

  IF v_dup_kat IS NOT NULL THEN
    RAISE EXCEPTION 'Kode singkatan "%" sudah dipakai oleh kategori "%". Gunakan singkatan unik lain.', v_prefix, v_dup_kat;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.sparepart_categories
    WHERE lower(trim(kategori)) = lower(v_kategori)
      AND (v_id IS NULL OR id <> v_id)
  ) THEN
    RAISE EXCEPTION 'Nama kategori "%" sudah terdaftar.', v_kategori;
  END IF;

  IF v_id IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('autonum:sparepart_category'));
    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(category_code, '^CAT-(\d+)$'))[1]::integer
        FROM public.sparepart_categories
        WHERE category_code ~ '^CAT-\d+$'
      )
    ) INTO v_seq;
    v_code := public.fn_format_autonum('CAT', v_seq, 2);

    INSERT INTO public.sparepart_categories (
      category_code, kategori, kode_prefix, lacak_stok, urut, is_active, updated_at
    ) VALUES (
      v_code,
      v_kategori,
      v_prefix,
      COALESCE((p_cat ->> 'lacak_stok')::boolean, true),
      COALESCE((p_cat ->> 'urut')::integer, v_seq),
      COALESCE((p_cat ->> 'is_active')::boolean, true),
      now()
    )
    RETURNING * INTO v_row;
  ELSE
    UPDATE public.sparepart_categories
    SET
      kategori = v_kategori,
      kode_prefix = v_prefix,
      lacak_stok = COALESCE((p_cat ->> 'lacak_stok')::boolean, lacak_stok),
      urut = COALESCE((p_cat ->> 'urut')::integer, urut),
      is_active = COALESCE((p_cat ->> 'is_active')::boolean, is_active),
      updated_at = now()
    WHERE id = v_id
    RETURNING * INTO v_row;

    IF v_row.id IS NULL THEN
      RAISE EXCEPTION 'Kategori tidak ditemukan.';
    END IF;
  END IF;

  RETURN to_jsonb(v_row);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_save_sparepart_category(jsonb) TO authenticated;

-- 8H. Kategori Pekerjaan (`rpc_save_asset_category`), UOM (`rpc_save_uom_unit`), & Vendor (`rpc_save_vendor`)
CREATE OR REPLACE FUNCTION public.rpc_save_asset_category(p_cat jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid := NULLIF(trim(COALESCE(p_cat ->> 'id', '')), '')::uuid;
  v_pekerjaan text := trim(COALESCE(p_cat ->> 'pekerjaan', ''));
  v_seq integer;
  v_code text;
  v_row public.asset_categories;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat mengelola Kategori Pekerjaan.';
  END IF;
  IF v_pekerjaan = '' THEN
    RAISE EXCEPTION 'Nama pekerjaan wajib diisi.';
  END IF;

  IF v_id IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('autonum:asset_category'));
    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(category_code, '^KPK-(\d+)$'))[1]::integer
        FROM public.asset_categories
        WHERE category_code ~ '^KPK-\d+$'
      )
    ) INTO v_seq;
    v_code := public.fn_format_autonum('KPK', v_seq, 2);

    INSERT INTO public.asset_categories (
      category_code, pekerjaan, area, divisi, daftar_mesin, is_active, updated_at
    ) VALUES (
      v_code,
      v_pekerjaan,
      trim(COALESCE(p_cat ->> 'area', '')),
      COALESCE(NULLIF(trim(COALESCE(p_cat ->> 'divisi', '')), ''), 'Mesin Produksi'),
      COALESCE(p_cat -> 'daftar_mesin', '[]'::jsonb),
      COALESCE((p_cat ->> 'is_active')::boolean, true),
      now()
    )
    RETURNING * INTO v_row;
  ELSE
    UPDATE public.asset_categories
    SET
      pekerjaan = v_pekerjaan,
      area = trim(COALESCE(p_cat ->> 'area', '')),
      divisi = COALESCE(NULLIF(trim(COALESCE(p_cat ->> 'divisi', '')), ''), divisi),
      daftar_mesin = COALESCE(p_cat -> 'daftar_mesin', daftar_mesin),
      is_active = COALESCE((p_cat ->> 'is_active')::boolean, is_active),
      updated_at = now()
    WHERE id = v_id
    RETURNING * INTO v_row;
  END IF;

  RETURN to_jsonb(v_row);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_save_asset_category(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.rpc_save_uom_unit(p_uom jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid := NULLIF(trim(COALESCE(p_uom ->> 'id', '')), '')::uuid;
  v_kode text := lower(trim(COALESCE(p_uom ->> 'kode_satuan', '')));
  v_nama text := trim(COALESCE(p_uom ->> 'nama_satuan', ''));
  v_seq integer;
  v_uom_code text;
  v_row public.uom_units;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat mengelola Master Satuan (UOM).';
  END IF;
  IF v_kode = '' OR v_nama = '' THEN
    RAISE EXCEPTION 'Simbol satuan dan nama satuan wajib diisi.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.uom_units
    WHERE lower(trim(kode_satuan)) = v_kode
      AND (v_id IS NULL OR id <> v_id)
  ) THEN
    RAISE EXCEPTION 'Simbol satuan "%" sudah terdaftar.', v_kode;
  END IF;

  IF v_id IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('autonum:uom'));
    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(uom_code, '^UOM-(\d+)$'))[1]::integer
        FROM public.uom_units
        WHERE uom_code ~ '^UOM-\d+$'
      )
    ) INTO v_seq;
    v_uom_code := public.fn_format_autonum('UOM', v_seq, 2);

    INSERT INTO public.uom_units (
      uom_code, kode_satuan, nama_satuan, deskripsi, is_active, updated_at
    ) VALUES (
      v_uom_code,
      v_kode,
      v_nama,
      trim(COALESCE(p_uom ->> 'deskripsi', '')),
      COALESCE((p_uom ->> 'is_active')::boolean, true),
      now()
    )
    RETURNING * INTO v_row;
  ELSE
    UPDATE public.uom_units
    SET
      kode_satuan = v_kode,
      nama_satuan = v_nama,
      deskripsi = trim(COALESCE(p_uom ->> 'deskripsi', '')),
      is_active = COALESCE((p_uom ->> 'is_active')::boolean, is_active),
      updated_at = now()
    WHERE id = v_id
    RETURNING * INTO v_row;
  END IF;

  RETURN to_jsonb(v_row);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_save_uom_unit(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.rpc_save_vendor(p_vendor jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid := NULLIF(trim(COALESCE(p_vendor ->> 'id', '')), '')::uuid;
  v_nama text := trim(COALESCE(p_vendor ->> 'nama_vendor', ''));
  v_seq integer;
  v_code text;
  v_row public.vendors;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat mengelola Master Vendor.';
  END IF;
  IF v_nama = '' THEN
    RAISE EXCEPTION 'Nama vendor wajib diisi.';
  END IF;

  IF v_id IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('autonum:vendor'));
    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(vendor_code, '^VND-(\d+)$'))[1]::integer
        FROM public.vendors
        WHERE vendor_code ~ '^VND-\d+$'
      )
    ) INTO v_seq;
    v_code := public.fn_format_autonum('VND', v_seq, 4);

    INSERT INTO public.vendors (
      vendor_code, nama_vendor, kontak, telepon, email, alamat, catatan, status, updated_at
    ) VALUES (
      v_code,
      v_nama,
      trim(COALESCE(p_vendor ->> 'kontak', '')),
      trim(COALESCE(p_vendor ->> 'telepon', '')),
      trim(COALESCE(p_vendor ->> 'email', '')),
      trim(COALESCE(p_vendor ->> 'alamat', '')),
      trim(COALESCE(p_vendor ->> 'catatan', '')),
      COALESCE(NULLIF(trim(COALESCE(p_vendor ->> 'status', '')), ''), 'Aktif'),
      now()
    )
    RETURNING * INTO v_row;
  ELSE
    UPDATE public.vendors
    SET
      -- `vendor_code` dikunci permanen pada edit
      nama_vendor = v_nama,
      kontak = trim(COALESCE(p_vendor ->> 'kontak', '')),
      telepon = trim(COALESCE(p_vendor ->> 'telepon', '')),
      email = trim(COALESCE(p_vendor ->> 'email', '')),
      alamat = trim(COALESCE(p_vendor ->> 'alamat', '')),
      catatan = trim(COALESCE(p_vendor ->> 'catatan', '')),
      status = COALESCE(NULLIF(trim(COALESCE(p_vendor ->> 'status', '')), ''), status),
      updated_at = now()
    WHERE id = v_id
    RETURNING * INTO v_row;
  END IF;

  RETURN to_jsonb(v_row);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_save_vendor(jsonb) TO authenticated;

-- 8I. Master Equipment / Mesin (`rpc_save_asset_with_spec`)
--     - `system_code`: Auto `AST-0001` (4 digit gap-filling)
--     - `equipment_prefix` (manual / pilih prefix tersimpan) + nomor urut otomatis gap-filling (`CH-01`, `ABF-02`, `BLR-01`)
--     - `id_equipment` (nameplate tambahan opsional): auto-trim & UPPERCASE
CREATE OR REPLACE FUNCTION public.rpc_save_asset_with_spec(
  p_asset jsonb,
  p_spec jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_asset_id uuid := NULLIF(trim(COALESCE(p_asset ->> 'id', '')), '')::uuid;
  v_existing record;
  v_prefix text;
  v_system_code text;
  v_asset_code text;
  v_id_equipment text := upper(trim(COALESCE(p_asset ->> 'id_equipment', '')));
  v_asset_name text := trim(COALESCE(p_asset ->> 'asset_name', ''));
  v_facility text;
  v_gedung text;
  v_divisi text;
  v_department text;
  v_lokasi text;
  v_area_id uuid := NULLIF(trim(COALESCE(p_asset ->> 'area_id', '')), '')::uuid;
  v_room_id uuid := NULLIF(trim(COALESCE(p_asset ->> 'room_id', '')), '')::uuid;
  v_seq_sys integer;
  v_seq_eq integer;
  v_pad integer;
  v_regenerate_code boolean := COALESCE((p_asset ->> 'regenerate_code')::boolean, false);
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat menyimpan data Master Mesin.';
  END IF;

  IF v_asset_name = '' THEN
    RAISE EXCEPTION 'Nama mesin / equipment wajib diisi.';
  END IF;

  SELECT id INTO v_user_id
  FROM public.users
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  v_divisi := COALESCE(NULLIF(trim(COALESCE(p_asset ->> 'divisi', '')), ''), 'Mesin Produksi');
  v_department := CASE WHEN v_divisi IN ('Facility', 'Utility') THEN 'Facility' ELSE 'Machine' END;
  v_gedung := COALESCE(NULLIF(trim(COALESCE(p_asset ->> 'gedung_area', '')), ''), 'LBI 1');
  v_facility := CASE WHEN v_gedung LIKE 'LBI 2%' THEN 'LBI 2' ELSE 'LBI 1' END;
  v_lokasi := COALESCE(
    NULLIF(trim(COALESCE(p_asset ->> 'lokasi', '')), ''),
    CASE
      WHEN v_facility = 'LBI 2' AND v_divisi IN ('Facility', 'Utility') THEN 'Fac & Utl LBI 2'
      WHEN v_facility = 'LBI 2' THEN 'Mesin LBI 2'
      WHEN v_divisi IN ('Facility', 'Utility') THEN 'Fac & Utl LBI 1'
      ELSE 'Mesin LBI 1'
    END
  );

  -- Bersihkan prefix equipment (input manual huruf kapital atau dari saran histori)
  v_prefix := upper(regexp_replace(trim(COALESCE(p_asset ->> 'equipment_prefix', '')), '[-\s]+$', ''));
  v_prefix := regexp_replace(v_prefix, '[^A-Z0-9_-]', '', 'g');

  -- Fallback jika client lama hanya mengirim `asset_code` (mis. `CH-01` atau `CH`)
  IF v_prefix = '' THEN
    v_asset_code := upper(trim(COALESCE(p_asset ->> 'asset_code', '')));
    IF v_asset_code ~ '^.+-\d+$' THEN
      v_prefix := regexp_replace(v_asset_code, '-\d+$', '');
    ELSE
      v_prefix := regexp_replace(v_asset_code, '[-\s]+$', '');
    END IF;
  END IF;

  IF v_asset_id IS NULL THEN
    IF v_prefix = '' THEN
      RAISE EXCEPTION 'Prefix ID Equipment / Kode Mesin wajib diisi (contoh: CH, ABF, BLR).';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext('autonum:asset:system'));
    PERFORM pg_advisory_xact_lock(hashtext('autonum:asset:prefix:' || v_prefix));

    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(system_code, '^AST-(\d+)$'))[1]::integer
        FROM public.master_assets
        WHERE system_code ~ '^AST-\d+$'
      )
    ) INTO v_seq_sys;

    SELECT COALESCE(MAX(length((regexp_match(upper(trim(asset_code)), '^' || public.fn_escape_regex(v_prefix) || '-(\d+)$'))[1])), 2)
    INTO v_pad
    FROM public.master_assets
    WHERE upper(trim(asset_code)) ~ ('^' || public.fn_escape_regex(v_prefix) || '-\d+$');

    v_pad := GREATEST(2, LEAST(v_pad, 4));

    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(upper(trim(asset_code)), '^' || public.fn_escape_regex(v_prefix) || '-(\d+)$'))[1]::integer
        FROM public.master_assets
        WHERE upper(trim(asset_code)) ~ ('^' || public.fn_escape_regex(v_prefix) || '-\d+$')
      )
    ) INTO v_seq_eq;

    v_system_code := public.fn_format_autonum('AST', v_seq_sys, 4);
    v_asset_code := public.fn_format_autonum(v_prefix, v_seq_eq, v_pad);

    INSERT INTO public.master_assets (
      system_code,
      equipment_prefix,
      asset_code,
      asset_name,
      facility,
      area_zone,
      category,
      status,
      legacy_machine_id,
      divisi,
      department,
      gedung_area,
      lokasi,
      area_id,
      room_id,
      area_proses,
      no_urut_pm,
      id_equipment,
      tgl_nonaktif_pm,
      catatan_pm,
      ikut_pm,
      tgl_disposan,
      ket_disposan,
      updated_at
    ) VALUES (
      v_system_code,
      v_prefix,
      v_asset_code,
      v_asset_name,
      v_facility,
      COALESCE(NULLIF(trim(COALESCE(p_asset ->> 'area_zone', '')), ''), v_gedung),
      COALESCE(NULLIF(trim(COALESCE(p_asset ->> 'category', '')), ''), v_divisi),
      COALESCE(NULLIF(trim(COALESCE(p_asset ->> 'status', '')), ''), 'Operasional'),
      NULLIF(trim(COALESCE(p_asset ->> 'legacy_machine_id', '')), ''),
      v_divisi,
      v_department,
      v_gedung,
      v_lokasi,
      v_area_id,
      v_room_id,
      trim(COALESCE(p_asset ->> 'area_proses', '')),
      NULLIF(trim(COALESCE(p_asset ->> 'no_urut_pm', '')), '')::integer,
      v_id_equipment,
      NULLIF(trim(COALESCE(p_asset ->> 'tgl_nonaktif_pm', '')), '')::date,
      trim(COALESCE(p_asset ->> 'catatan_pm', '')),
      COALESCE((p_asset ->> 'ikut_pm')::boolean, true),
      NULLIF(trim(COALESCE(p_asset ->> 'tgl_disposan', '')), '')::date,
      trim(COALESCE(p_asset ->> 'ket_disposan', '')),
      now()
    )
    RETURNING id INTO v_asset_id;
  ELSE
    SELECT * INTO v_existing
    FROM public.master_assets
    WHERE id = v_asset_id
    FOR UPDATE;

    IF v_existing.id IS NULL THEN
      RAISE EXCEPTION 'Data mesin tidak ditemukan.';
    END IF;

    -- Pada mode Edit: pertahankan `asset_code` asli kecuali user secara eksplisit mengubah prefix (`v_regenerate_code = true`)
    IF v_regenerate_code AND v_prefix <> '' AND upper(trim(COALESCE(v_existing.equipment_prefix, ''))) IS DISTINCT FROM v_prefix THEN
      PERFORM pg_advisory_xact_lock(hashtext('autonum:asset:prefix:' || v_prefix));

      SELECT COALESCE(MAX(length((regexp_match(upper(trim(asset_code)), '^' || public.fn_escape_regex(v_prefix) || '-(\d+)$'))[1])), 2)
      INTO v_pad
      FROM public.master_assets
      WHERE id <> v_asset_id
        AND upper(trim(asset_code)) ~ ('^' || public.fn_escape_regex(v_prefix) || '-\d+$');

      v_pad := GREATEST(2, LEAST(v_pad, 4));

      SELECT public.fn_find_smallest_missing_seq(
        ARRAY(
          SELECT (regexp_match(upper(trim(asset_code)), '^' || public.fn_escape_regex(v_prefix) || '-(\d+)$'))[1]::integer
          FROM public.master_assets
          WHERE id <> v_asset_id
            AND upper(trim(asset_code)) ~ ('^' || public.fn_escape_regex(v_prefix) || '-\d+$')
        )
      ) INTO v_seq_eq;

      v_asset_code := public.fn_format_autonum(v_prefix, v_seq_eq, v_pad);
    ELSE
      v_asset_code := v_existing.asset_code;
      v_prefix := COALESCE(NULLIF(v_existing.equipment_prefix, ''), v_prefix);
    END IF;

    UPDATE public.master_assets
    SET
      equipment_prefix = v_prefix,
      asset_code = v_asset_code,
      asset_name = v_asset_name,
      facility = v_facility,
      area_zone = COALESCE(NULLIF(trim(COALESCE(p_asset ->> 'area_zone', '')), ''), v_gedung),
      category = COALESCE(NULLIF(trim(COALESCE(p_asset ->> 'category', '')), ''), v_divisi),
      status = COALESCE(NULLIF(trim(COALESCE(p_asset ->> 'status', '')), ''), status),
      divisi = v_divisi,
      department = v_department,
      gedung_area = v_gedung,
      lokasi = v_lokasi,
      area_id = COALESCE(v_area_id, area_id),
      room_id = COALESCE(v_room_id, room_id),
      area_proses = trim(COALESCE(p_asset ->> 'area_proses', '')),
      no_urut_pm = NULLIF(trim(COALESCE(p_asset ->> 'no_urut_pm', '')), '')::integer,
      id_equipment = v_id_equipment,
      tgl_nonaktif_pm = NULLIF(trim(COALESCE(p_asset ->> 'tgl_nonaktif_pm', '')), '')::date,
      catatan_pm = trim(COALESCE(p_asset ->> 'catatan_pm', '')),
      ikut_pm = COALESCE((p_asset ->> 'ikut_pm')::boolean, true),
      tgl_disposan = NULLIF(trim(COALESCE(p_asset ->> 'tgl_disposan', '')), '')::date,
      ket_disposan = trim(COALESCE(p_asset ->> 'ket_disposan', '')),
      updated_at = now()
    WHERE id = v_asset_id;
  END IF;

  INSERT INTO public.asset_specs (
    asset_id,
    id_mesin,
    kritikalitas,
    merk,
    model,
    no_seri,
    tahun,
    kapasitas,
    daya,
    tegangan,
    vendor,
    tgl_instalasi,
    manual_url,
    spek_lain,
    catatan,
    komponen_utama,
    foto_path,
    foto_url,
    updated_by,
    updated_at
  ) VALUES (
    v_asset_id,
    v_asset_code,
    COALESCE(NULLIF(trim(COALESCE(p_spec ->> 'kritikalitas', '')), ''), 'Medium'),
    trim(COALESCE(p_spec ->> 'merk', '')),
    trim(COALESCE(p_spec ->> 'model', '')),
    trim(COALESCE(p_spec ->> 'no_seri', '')),
    trim(COALESCE(p_spec ->> 'tahun', '')),
    trim(COALESCE(p_spec ->> 'kapasitas', '')),
    trim(COALESCE(p_spec ->> 'daya', '')),
    trim(COALESCE(p_spec ->> 'tegangan', '')),
    trim(COALESCE(p_spec ->> 'vendor', '')),
    NULLIF(trim(COALESCE(p_spec ->> 'tgl_instalasi', '')), '')::date,
    trim(COALESCE(p_spec ->> 'manual_url', '')),
    trim(COALESCE(p_spec ->> 'spek_lain', '')),
    trim(COALESCE(p_spec ->> 'catatan', '')),
    trim(COALESCE(p_spec ->> 'komponen_utama', '')),
    trim(COALESCE(p_spec ->> 'foto_path', '')),
    trim(COALESCE(p_spec ->> 'foto_url', '')),
    v_user_id,
    now()
  )
  ON CONFLICT (asset_id) DO UPDATE SET
    id_mesin = EXCLUDED.id_mesin,
    kritikalitas = EXCLUDED.kritikalitas,
    merk = EXCLUDED.merk,
    model = EXCLUDED.model,
    no_seri = EXCLUDED.no_seri,
    tahun = EXCLUDED.tahun,
    kapasitas = EXCLUDED.kapasitas,
    daya = EXCLUDED.daya,
    tegangan = EXCLUDED.tegangan,
    vendor = EXCLUDED.vendor,
    tgl_instalasi = EXCLUDED.tgl_instalasi,
    manual_url = EXCLUDED.manual_url,
    spek_lain = EXCLUDED.spek_lain,
    catatan = EXCLUDED.catatan,
    komponen_utama = EXCLUDED.komponen_utama,
    foto_path = CASE WHEN EXCLUDED.foto_path <> '' THEN EXCLUDED.foto_path ELSE public.asset_specs.foto_path END,
    foto_url = CASE WHEN EXCLUDED.foto_url <> '' THEN EXCLUDED.foto_url ELSE public.asset_specs.foto_url END,
    updated_by = v_user_id,
    updated_at = now();

  RETURN v_asset_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_save_asset_with_spec(jsonb, jsonb) TO authenticated;

-- Publikasikan `master_buildings` ke Supabase Realtime bila publikasi tersedia
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'master_buildings'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.master_buildings;
    END IF;
  END IF;
END $$;

COMMIT;
