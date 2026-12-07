-- ============================================================================
-- MTCCore LBI — Standarisasi ID Equipment 7-Segmen, Master Inisial, & RMXX
-- Format Standar: EQP/XXX/YYYYMM/RMXX/SingkatanMesin-XX/ME/GEDUNG
-- Contoh        : EQP/001/202707/RM01/CMP-02/ME/LBI1
--                 EQP/001/202707/RM01/BOI/ME/LBI1 (unit tunggal tanpa angka)
-- Cakupan:
--   1. Tabel baru `public.master_machine_initials` + RLS + Audit + Realtime + Seed
--   2. Standarisasi `public.master_rooms`: kode ruangan 2 digit tanpa strip
--      (`RM01`, `RM02`, ...) + kolom `building_code` (`LBI1`, `LBI2`, ...)
--   3. Perluasan `public.master_assets`: kolom `room_code` (`RMXX`) &
--      `physical_position` (posisi titik lokasi fisik opsional)
--   4. Engine SQL lookup Master Inisial, Smart Auto-Suggest nomor kembar,
--      2-phase re-index mode `auto`, konversi data lama (tetap `manual`),
--      dan update QR lookup agar menampilkan ruangan + posisi fisik.
-- Idempoten & aman dijalankan berulang.
-- ============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Tabel Master Inisial Mesin (`public.master_machine_initials`)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.master_machine_initials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  keyword_nama_mesin text NOT NULL,
  inisial text NOT NULL CHECK (inisial ~ '^[A-Z]{3}$'),
  keterangan text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_master_machine_initials_keyword_lower
  ON public.master_machine_initials (lower(trim(keyword_nama_mesin)));

CREATE INDEX IF NOT EXISTS idx_master_machine_initials_inisial
  ON public.master_machine_initials (inisial);

CREATE INDEX IF NOT EXISTS idx_master_machine_initials_active_len
  ON public.master_machine_initials (is_active, length(keyword_nama_mesin) DESC);

ALTER TABLE public.master_machine_initials ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "master_machine_initials_select_auth" ON public.master_machine_initials;
DROP POLICY IF EXISTS "master_machine_initials_insert_admin" ON public.master_machine_initials;
DROP POLICY IF EXISTS "master_machine_initials_update_admin" ON public.master_machine_initials;
DROP POLICY IF EXISTS "master_machine_initials_delete_admin" ON public.master_machine_initials;

CREATE POLICY "master_machine_initials_select_auth"
  ON public.master_machine_initials FOR SELECT TO authenticated
  USING (public.is_authenticated_active());

CREATE POLICY "master_machine_initials_insert_admin"
  ON public.master_machine_initials FOR INSERT TO authenticated
  WITH CHECK (public.is_admin_or_super());

CREATE POLICY "master_machine_initials_update_admin"
  ON public.master_machine_initials FOR UPDATE TO authenticated
  USING (public.is_admin_or_super())
  WITH CHECK (public.is_admin_or_super());

CREATE POLICY "master_machine_initials_delete_admin"
  ON public.master_machine_initials FOR DELETE TO authenticated
  USING (public.is_admin_or_super());

DROP TRIGGER IF EXISTS trg_audit_master_machine_initials ON public.master_machine_initials;
CREATE TRIGGER trg_audit_master_machine_initials
  AFTER INSERT OR UPDATE OR DELETE ON public.master_machine_initials
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_changes();

-- Seed data awal Master Inisial Mesin standar pabrik (idempoten via ON CONFLICT)
INSERT INTO public.master_machine_initials (keyword_nama_mesin, inisial, keterangan)
VALUES
  ('Kompresor',         'CMP', 'Mesin Kompresor Udara / Air Compressor'),
  ('Compressor',        'CMP', 'Air Compressor'),
  ('Boiler',            'BOI', 'Mesin Boiler / Steam Boiler'),
  ('AC Indoor',         'ACU', 'Unit AC Indoor / Split / Cassette'),
  ('AC Outdoor',        'ACO', 'Unit AC Outdoor / Condenser'),
  ('AC Standing',       'ACS', 'Unit AC Floor Standing'),
  ('Air Curtain',       'ACR', 'Air Curtain Pintu Area Produksi'),
  ('Air Blast Freezer', 'ABF', 'Unit Air Blast Freezer'),
  ('Air Blast Chiller', 'ABC', 'Unit Air Blast Chiller'),
  ('Chiller',           'CHL', 'Mesin Chiller / Water Chiller / Cold Chiller'),
  ('Cold Storage',      'CST', 'Unit Cold Storage / Freezer Room'),
  ('Freezer',           'FRZ', 'Unit Freezer'),
  ('Planetary Mixer',   'PMX', 'Mesin Planetary Mixer'),
  ('Vacuum Mixer',      'VMX', 'Mesin Vacuum Mixer'),
  ('Mixer',             'MXR', 'Mesin Mixer / Pengaduk'),
  ('Conveyor',          'CNV', 'Mesin Belt / Chain Conveyor'),
  ('Metal Detector',    'MTD', 'Mesin Metal Detector QC'),
  ('Checkweigher',      'CHW', 'Mesin Timbang Otomatis Checkweigher'),
  ('Vacuum Sealer',     'VCS', 'Mesin Vacuum Packaging / Sealer'),
  ('Tray Sealer',       'TRS', 'Mesin Tray Sealer'),
  ('Sealer',            'SLR', 'Mesin Continuous / Band Sealer'),
  ('Steam Kettle',      'STK', 'Mesin Steam Kettle / Cooking Kettle'),
  ('Steamer',           'STM', 'Mesin Steamer / Pengukus'),
  ('Fryer',             'FRY', 'Mesin Deep Fryer / Penggorengan'),
  ('Slicer',            'SLC', 'Mesin Pemotong / Slicer'),
  ('Grinder',           'GRD', 'Mesin Penggiling / Meat Grinder'),
  ('Cutter',            'CTR', 'Mesin Bowl Cutter / Pemotong'),
  ('Filling',           'FLG', 'Mesin Filling / Pengisian'),
  ('Packaging',         'PKG', 'Mesin Packaging / Pengemas'),
  ('Genset',            'GNS', 'Generator Set / Listrik Cadangan'),
  ('Pompa',             'PMP', 'Pompa Air / Transfer / Booster'),
  ('Pump',              'PMP', 'Water / Process Pump'),
  ('Panel Listrik',     'PNL', 'Panel Distribusi / Kontrol Listrik'),
  ('Exhaust Fan',       'EXF', 'Exhaust Fan / Blower Udara'),
  ('Cooling Tower',     'CLT', 'Unit Cooling Tower Utility'),
  ('Water Treatment',   'WTP', 'Sistem Pengolahan Air / WTP / RO'),
  ('WWTP',              'WWT', 'Instalasi Pengolahan Air Limbah')
ON CONFLICT (lower(trim(keyword_nama_mesin))) DO NOTHING;

-- RPC CRUD Master Inisial Mesin
CREATE OR REPLACE FUNCTION public.rpc_save_machine_initial(p_item jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid := NULLIF(trim(COALESCE(p_item ->> 'id', '')), '')::uuid;
  v_keyword text := trim(regexp_replace(COALESCE(p_item ->> 'keyword_nama_mesin', ''), '\s+', ' ', 'g'));
  v_inisial text := upper(regexp_replace(trim(COALESCE(p_item ->> 'inisial', '')), '[^A-Za-z]', '', 'g'));
  v_ket text := trim(COALESCE(p_item ->> 'keterangan', ''));
  v_active boolean := COALESCE((p_item ->> 'is_active')::boolean, true);
  v_row public.master_machine_initials;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat mengelola Master Inisial Mesin.';
  END IF;

  IF v_keyword = '' THEN
    RAISE EXCEPTION 'Kata kunci nama mesin wajib diisi.';
  END IF;

  IF v_inisial !~ '^[A-Z]{3}$' THEN
    RAISE EXCEPTION 'Inisial wajib tepat 3 huruf kapital (contoh: CMP, BOI, ACU).';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.master_machine_initials
    WHERE lower(trim(keyword_nama_mesin)) = lower(v_keyword)
      AND (v_id IS NULL OR id <> v_id)
  ) THEN
    RAISE EXCEPTION 'Kata kunci "%" sudah terdaftar pada Master Inisial.', v_keyword;
  END IF;

  IF v_id IS NULL THEN
    INSERT INTO public.master_machine_initials (
      keyword_nama_mesin, inisial, keterangan, is_active, updated_at
    ) VALUES (
      v_keyword, v_inisial, v_ket, v_active, now()
    )
    RETURNING * INTO v_row;
  ELSE
    UPDATE public.master_machine_initials
    SET
      keyword_nama_mesin = v_keyword,
      inisial = v_inisial,
      keterangan = v_ket,
      is_active = v_active,
      updated_at = now()
    WHERE id = v_id
    RETURNING * INTO v_row;

    IF v_row.id IS NULL THEN
      RAISE EXCEPTION 'Data Master Inisial tidak ditemukan.';
    END IF;
  END IF;

  RETURN to_jsonb(v_row);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_save_machine_initial(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.rpc_delete_machine_initial(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleted text;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat menghapus Master Inisial Mesin.';
  END IF;

  DELETE FROM public.master_machine_initials
  WHERE id = p_id
  RETURNING keyword_nama_mesin INTO v_deleted;

  IF v_deleted IS NULL THEN
    RAISE EXCEPTION 'Data Master Inisial tidak ditemukan.';
  END IF;

  RETURN jsonb_build_object('deleted', true, 'keyword', v_deleted);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_delete_machine_initial(uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 2. Standarisasi Kode Ruangan Tanpa Strip (`RM01`, `RM02`, ...) & `building_code`
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_normalize_room_code(p_code text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_clean text := upper(trim(COALESCE(p_code, '')));
  v_digits text;
BEGIN
  IF v_clean = '' THEN
    RETURN 'RM00';
  END IF;

  -- Jika format RM-001 / RM-01 / RM001 / RM01 / RM1 (aman tanpa cast integer overflow)
  IF v_clean ~ '^RM-?\d+$' THEN
    v_digits := regexp_replace((regexp_match(v_clean, '^RM-?(\d+)$'))[1], '^0+', '');
    IF v_digits = '' THEN
      RETURN 'RM00';
    END IF;
    RETURN 'RM' || lpad(v_digits, GREATEST(2, length(v_digits)), '0');
  END IF;

  -- Fallback: bersihkan tanda strip/spasi
  v_clean := regexp_replace(v_clean, '[^A-Z0-9]+', '', 'g');
  IF v_clean = '' THEN
    RETURN 'RM00';
  END IF;
  RETURN left(v_clean, 10);
END;
$$;

ALTER TABLE public.master_rooms
  ADD COLUMN IF NOT EXISTS building_code text NOT NULL DEFAULT 'LBI1';

CREATE INDEX IF NOT EXISTS idx_master_rooms_building_code
  ON public.master_rooms (building_code, room_code);

-- Backfill `master_rooms.building_code` dari `master_buildings`
UPDATE public.master_rooms mr
SET building_code = public.fn_derive_building_short_code(mb.building_name)
FROM public.master_buildings mb
WHERE mr.parent_building_id = mb.id;

-- Konversi aman `master_rooms.room_code` existing (`RM-001` -> `RM01`, 2-phase anti-tabrak per gedung)
DO $$
DECLARE
  v_bldg record;
  v_room record;
  v_used integer[];
  v_seq integer;
  v_new_code text;
BEGIN
  CREATE TEMP TABLE IF NOT EXISTS _tmp_room_reformat (
    room_id uuid PRIMARY KEY,
    new_code text NOT NULL
  ) ON COMMIT DROP;
  TRUNCATE _tmp_room_reformat;

  FOR v_bldg IN
    SELECT DISTINCT parent_building_id FROM public.master_rooms
  LOOP
    v_used := ARRAY[]::integer[];

    FOR v_room IN
      SELECT id, room_code
      FROM public.master_rooms
      WHERE parent_building_id = v_bldg.parent_building_id
      ORDER BY
        CASE
          WHEN upper(trim(room_code)) ~ '^RM-?\d+$'
            THEN (regexp_match(upper(trim(room_code)), '^RM-?(\d+)$'))[1]::integer
          ELSE 999999
        END ASC,
        created_at ASC,
        id ASC
    LOOP
      IF upper(trim(v_room.room_code)) ~ '^RM-?\d+$' THEN
        v_seq := GREATEST(1, (regexp_match(upper(trim(v_room.room_code)), '^RM-?(\d+)$'))[1]::integer);
        IF v_seq = ANY(v_used) THEN
          v_seq := public.fn_find_smallest_missing_seq(v_used);
        END IF;
      ELSE
        v_seq := public.fn_find_smallest_missing_seq(v_used);
      END IF;

      v_used := array_append(v_used, v_seq);
      v_new_code := 'RM' || lpad(v_seq::text, GREATEST(2, length(v_seq::text)), '0');

      IF upper(trim(v_room.room_code)) IS DISTINCT FROM v_new_code THEN
        INSERT INTO _tmp_room_reformat (room_id, new_code)
        VALUES (v_room.id, v_new_code);
      END IF;
    END LOOP;
  END LOOP;

  IF EXISTS (SELECT 1 FROM _tmp_room_reformat) THEN
    UPDATE public.master_rooms mr
    SET room_code = '__RM__/' || mr.id::text
    FROM _tmp_room_reformat t
    WHERE mr.id = t.room_id;

    UPDATE public.master_rooms mr
    SET room_code = t.new_code, updated_at = now()
    FROM _tmp_room_reformat t
    WHERE mr.id = t.room_id;
  END IF;
END $$;

-- Perbarui `rpc_save_master_building` agar sinkronkan `master_rooms.building_code` saat nama gedung diubah
CREATE OR REPLACE FUNCTION public.rpc_save_master_building(p_building jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid := NULLIF(trim(COALESCE(p_building ->> 'id', '')), '')::uuid;
  v_name text := trim(COALESCE(p_building ->> 'building_name', ''));
  v_group text;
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

  v_group := CASE
    WHEN v_name ILIKE '%lbi 2%' OR v_name ILIKE '%lbi2%' THEN 'LBI 2'
    WHEN v_name ILIKE '%non-gedung%' OR v_name ILIKE '%outdoor%' OR v_name ILIKE '%luar%' THEN 'Non-Gedung'
    ELSE 'LBI 1'
  END;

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

    UPDATE public.master_areas
    SET gedung = v_name, updated_at = now()
    WHERE building_id = v_id;

    UPDATE public.master_rooms
    SET building_code = public.fn_derive_building_short_code(v_name), updated_at = now()
    WHERE parent_building_id = v_id;
  END IF;

  RETURN to_jsonb(v_row);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_save_master_building(jsonb) TO authenticated;

-- Perbarui `rpc_save_master_room`: format `RM01`, `RM02`, ... (2 digit tanpa strip) + `building_code`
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
  v_loc_type text := COALESCE(NULLIF(trim(COALESCE(p_room ->> 'location_type', '')), ''), 'Ruangan');
  v_building_name text;
  v_building_code text;
  v_existing record;
  v_seq integer;
  v_code text;
  v_row public.master_rooms;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat mengelola Master Ruangan / Area.';
  END IF;

  IF v_room_name = '' THEN
    RAISE EXCEPTION 'Nama ruangan / area wajib diisi.';
  END IF;

  IF v_loc_type NOT IN ('Ruangan', 'Area') THEN
    v_loc_type := 'Ruangan';
  END IF;

  IF v_building_id IS NULL AND v_area_id IS NOT NULL THEN
    SELECT building_id INTO v_building_id
    FROM public.master_areas
    WHERE id = v_area_id;
  END IF;

  SELECT building_name INTO v_building_name
  FROM public.master_buildings
  WHERE id = v_building_id;

  IF v_building_id IS NULL OR v_building_name IS NULL THEN
    RAISE EXCEPTION 'Gedung induk wajib dipilih terlebih dahulu.';
  END IF;

  v_building_code := public.fn_derive_building_short_code(v_building_name);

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
        SELECT (regexp_match(upper(trim(room_code)), '^RM-?(\d+)$'))[1]::integer
        FROM public.master_rooms
        WHERE parent_building_id = v_building_id
          AND upper(trim(room_code)) ~ '^RM-?\d+$'
      )
    ) INTO v_seq;

    v_code := 'RM' || lpad(GREATEST(1, v_seq)::text, GREATEST(2, length(GREATEST(1, v_seq)::text)), '0');

    INSERT INTO public.master_rooms (
      room_code, room_name, location_type, parent_building_id, building_code, area_id, is_active, updated_at
    ) VALUES (
      v_code,
      v_room_name,
      v_loc_type,
      v_building_id,
      v_building_code,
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
      RAISE EXCEPTION 'Data ruangan / area tidak ditemukan.';
    END IF;

    IF v_existing.parent_building_id IS DISTINCT FROM v_building_id THEN
      PERFORM pg_advisory_xact_lock(hashtext('autonum:room:' || v_building_id::text));
      SELECT public.fn_find_smallest_missing_seq(
        ARRAY(
          SELECT (regexp_match(upper(trim(room_code)), '^RM-?(\d+)$'))[1]::integer
          FROM public.master_rooms
          WHERE parent_building_id = v_building_id
            AND id <> v_id
            AND upper(trim(room_code)) ~ '^RM-?\d+$'
        )
      ) INTO v_seq;
      v_code := 'RM' || lpad(GREATEST(1, v_seq)::text, GREATEST(2, length(GREATEST(1, v_seq)::text)), '0');
    ELSE
      v_code := public.fn_normalize_room_code(v_existing.room_code);
    END IF;

    UPDATE public.master_rooms
    SET
      room_code = v_code,
      room_name = v_room_name,
      location_type = v_loc_type,
      parent_building_id = v_building_id,
      building_code = v_building_code,
      area_id = v_area_id,
      is_active = COALESCE((p_room ->> 'is_active')::boolean, is_active),
      updated_at = now()
    WHERE id = v_id
    RETURNING * INTO v_row;

    -- Sinkronkan `master_assets.room_code` untuk mesin yang terikat ke `room_id` ini
    UPDATE public.master_assets
    SET room_code = v_code, updated_at = now()
    WHERE room_id = v_id
      AND room_code IS DISTINCT FROM v_code;

    IF FOUND THEN
      PERFORM public.fn_reindex_auto_assets();
    END IF;
  END IF;

  RETURN to_jsonb(v_row);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_save_master_room(jsonb) TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. Perluas `public.master_assets` dengan `room_code` (RMXX) & `physical_position`
-- ----------------------------------------------------------------------------
ALTER TABLE public.master_assets
  ADD COLUMN IF NOT EXISTS room_code text NOT NULL DEFAULT 'RM00',
  ADD COLUMN IF NOT EXISTS physical_position text NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_master_assets_room_id
  ON public.master_assets (room_id);

CREATE INDEX IF NOT EXISTS idx_master_assets_room_code
  ON public.master_assets (building_code, room_code);

CREATE INDEX IF NOT EXISTS idx_master_assets_bldg_room_abbr
  ON public.master_assets (building_code, room_code, machine_abbr);

-- Backfill `room_code` pada `master_assets` dari `master_rooms` jika `room_id` terisi
UPDATE public.master_assets ma
SET room_code = public.fn_normalize_room_code(mr.room_code)
FROM public.master_rooms mr
WHERE ma.room_id = mr.id;

-- ----------------------------------------------------------------------------
-- 4. Fungsi Lookup Master Inisial, Smart Auto-Suggest Unit Kembar, & Builder 7-Segmen
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_lookup_machine_initial(p_name text)
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  v_raw text := trim(COALESCE(p_name, ''));
  v_matched text;
  v_clean text;
  v_tokens text[];
  v_words text[] := ARRAY[]::text[];
  v_tok text;
  v_fallback text := '';
BEGIN
  IF v_raw = '' THEN
    RETURN 'EQP';
  END IF;

  -- 1. Prioritaskan kecocokan kata kunci terpanjang dari `master_machine_initials`
  --    (gunakan `strpos` literal agar bebas wildcard LIKE `%`/`_`)
  SELECT m.inisial INTO v_matched
  FROM public.master_machine_initials m
  WHERE m.is_active = true
    AND strpos(lower(v_raw), lower(trim(m.keyword_nama_mesin))) > 0
  ORDER BY length(trim(m.keyword_nama_mesin)) DESC, m.created_at ASC
  LIMIT 1;

  IF v_matched IS NOT NULL AND v_matched ~ '^[A-Z]{3}$' THEN
    RETURN v_matched;
  END IF;

  -- 2. Fallback deterministik 3 huruf kapital bila jenis mesin belum ada di Master Inisial
  v_clean := regexp_replace(v_raw, '[^A-Za-z]+', ' ', 'g');
  v_clean := trim(regexp_replace(v_clean, '\s+', ' ', 'g'));
  IF v_clean = '' THEN
    RETURN 'EQP';
  END IF;

  v_tokens := string_to_array(v_clean, ' ');
  FOREACH v_tok IN ARRAY v_tokens LOOP
    IF v_tok ~ '^[A-Za-z]+$' THEN
      v_words := array_append(v_words, upper(v_tok));
    END IF;
  END LOOP;

  IF COALESCE(array_length(v_words, 1), 0) = 0 THEN
    RETURN 'EQP';
  ELSIF array_length(v_words, 1) = 1 THEN
    v_fallback := left(v_words[1], 3);
  ELSIF array_length(v_words, 1) = 2 THEN
    v_fallback := left(v_words[1], 2) || left(v_words[2], 1);
  ELSE
    v_fallback := left(v_words[1], 1) || left(v_words[2], 1) || left(v_words[3], 1);
  END IF;

  v_fallback := rpad(left(v_fallback, 3), 3, 'X');
  RETURN v_fallback;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_extract_machine_unit_number(p_name text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_clean text;
  v_tokens text[];
  v_tok text;
  v_last_num text := NULL;
BEGIN
  v_clean := regexp_replace(COALESCE(p_name, ''), '[^A-Za-z0-9]+', ' ', 'g');
  v_clean := regexp_replace(v_clean, '([A-Za-z])([0-9])', '\1 \2', 'g');
  v_clean := regexp_replace(v_clean, '([0-9])([A-Za-z])', '\1 \2', 'g');
  v_clean := trim(regexp_replace(v_clean, '\s+', ' ', 'g'));

  IF v_clean = '' THEN
    RETURN NULL;
  END IF;

  v_tokens := string_to_array(v_clean, ' ');
  FOREACH v_tok IN ARRAY v_tokens LOOP
    IF v_tok ~ '^[0-9]+$' THEN
      v_last_num := COALESCE(NULLIF(regexp_replace(v_tok, '^0+', ''), ''), '0');
    END IF;
  END LOOP;

  IF v_last_num IS NULL THEN
    RETURN NULL;
  END IF;

  RETURN lpad(v_last_num, GREATEST(2, length(v_last_num)), '0');
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_generate_machine_abbr_v2(
  p_name text,
  p_building_code text DEFAULT NULL,
  p_room_code text DEFAULT NULL,
  p_exclude_asset_id uuid DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  v_initial text;
  v_num_str text;
  v_bldg text := upper(regexp_replace(trim(COALESCE(p_building_code, '')), '[^A-Za-z0-9]+', '', 'g'));
  v_room text := public.fn_normalize_room_code(p_room_code);
  v_used_units integer[];
  v_has_any boolean := false;
  v_next_unit integer;
BEGIN
  v_initial := public.fn_lookup_machine_initial(p_name);
  v_num_str := public.fn_extract_machine_unit_number(p_name);

  -- Jika nama mesin mengandung angka, gunakan langsung sebagai -XX (mis. CMP-02, ACU-01)
  IF v_num_str IS NOT NULL THEN
    RETURN v_initial || '-' || v_num_str;
  END IF;

  -- Jika nama mesin tidak mengandung angka, cek Smart Auto-Suggest nomor kembar
  -- di Gedung + Ruangan (RMXX) yang sama (hanya jika RMXX bukan RM00)
  IF v_bldg <> '' AND v_room <> 'RM00' THEN
    SELECT EXISTS (
      SELECT 1 FROM public.master_assets a
      WHERE upper(trim(a.building_code)) = v_bldg
        AND public.fn_normalize_room_code(a.room_code) = v_room
        AND (p_exclude_asset_id IS NULL OR a.id <> p_exclude_asset_id)
        AND (
          upper(trim(a.machine_abbr)) = v_initial
          OR upper(trim(a.machine_abbr)) ~ ('^' || public.fn_escape_regex(v_initial) || '-\d+$')
        )
    ) INTO v_has_any;

    IF v_has_any THEN
      SELECT COALESCE(
        ARRAY(
          SELECT DISTINCT
            CASE
              WHEN upper(trim(a.machine_abbr)) = v_initial THEN 1
              WHEN length((regexp_match(upper(trim(a.machine_abbr)), '^' || public.fn_escape_regex(v_initial) || '-(\d+)$'))[1]) <= 9
                THEN (regexp_match(upper(trim(a.machine_abbr)), '^' || public.fn_escape_regex(v_initial) || '-(\d+)$'))[1]::integer
              ELSE NULL
            END
          FROM public.master_assets a
          WHERE upper(trim(a.building_code)) = v_bldg
            AND public.fn_normalize_room_code(a.room_code) = v_room
            AND (p_exclude_asset_id IS NULL OR a.id <> p_exclude_asset_id)
            AND (
              upper(trim(a.machine_abbr)) = v_initial
              OR upper(trim(a.machine_abbr)) ~ ('^' || public.fn_escape_regex(v_initial) || '-\d+$')
            )
        ),
        ARRAY[]::integer[]
      ) INTO v_used_units;

      v_next_unit := public.fn_find_smallest_missing_seq(v_used_units);
      RETURN v_initial || '-' || lpad(v_next_unit::text, GREATEST(2, length(v_next_unit::text)), '0');
    END IF;
  END IF;

  -- Unit tunggal tanpa angka: hilangkan suffix -XX (mis. BOI)
  RETURN v_initial;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_build_equipment_id_v2(
  p_seq integer,
  p_period text,
  p_room_code text,
  p_abbr text,
  p_building_code text
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_seq integer := GREATEST(1, COALESCE(p_seq, 1));
  v_seq_str text;
  v_period text;
  v_room text;
  v_abbr text;
  v_bldg text;
BEGIN
  v_seq_str := lpad(v_seq::text, GREATEST(3, length(v_seq::text)), '0');
  v_period := CASE
    WHEN COALESCE(trim(p_period), '') ~ '^\d{6}$' THEN trim(p_period)
    ELSE '000000'
  END;
  v_room := public.fn_normalize_room_code(p_room_code);
  v_abbr := upper(regexp_replace(trim(COALESCE(p_abbr, '')), '[^A-Za-z0-9-]+', '', 'g'));
  v_abbr := trim(BOTH '-' FROM v_abbr);
  IF v_abbr = '' THEN
    v_abbr := 'EQP';
  END IF;
  v_bldg := upper(regexp_replace(trim(COALESCE(p_building_code, '')), '[^A-Za-z0-9]+', '', 'g'));
  IF v_bldg = '' THEN
    v_bldg := 'LBI1';
  END IF;

  RETURN 'EQP/' || v_seq_str || '/' || v_period || '/' || v_room || '/' || v_abbr || '/ME/' || v_bldg;
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. Perbarui Engine Re-Index Otomatis Khusus Mesin Mode 'auto' (Format 7-Segmen)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_reindex_auto_assets()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_used_seqs integer[];
  v_rec record;
  v_seq integer;
  v_abbr text;
  v_period text;
  v_room text;
  v_bldg text;
  v_new_code text;
  v_changed_count integer := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('autonum:asset:eqp'));

  SELECT COALESCE(
    ARRAY(
      SELECT DISTINCT (regexp_match(upper(trim(asset_code)), '^EQP/(\d+)/'))[1]::integer
      FROM public.master_assets
      WHERE numbering_mode = 'manual'
        AND upper(trim(asset_code)) ~ '^EQP/\d+/'
    ),
    ARRAY[]::integer[]
  ) INTO v_used_seqs;

  CREATE TEMP TABLE IF NOT EXISTS _tmp_auto_reindex_v2 (
    asset_id uuid PRIMARY KEY,
    new_code text NOT NULL,
    new_abbr text NOT NULL,
    new_period text NOT NULL,
    new_room text NOT NULL,
    new_bldg text NOT NULL
  ) ON COMMIT DROP;

  TRUNCATE _tmp_auto_reindex_v2;

  FOR v_rec IN
    SELECT
      a.id, a.asset_code, a.asset_name, a.procurement_period,
      a.machine_abbr, a.room_id, a.room_code, a.building_code, a.gedung_area, a.divisi,
      mr.room_code AS joined_room_code
    FROM public.master_assets a
    LEFT JOIN public.master_rooms mr ON mr.id = a.room_id
    WHERE a.numbering_mode = 'auto'
    ORDER BY a.created_at ASC, a.id ASC
    FOR UPDATE OF a
  LOOP
    v_seq := public.fn_find_smallest_missing_seq(v_used_seqs);
    v_used_seqs := array_append(v_used_seqs, v_seq);

    v_period := CASE
      WHEN COALESCE(v_rec.procurement_period, '') ~ '^\d{6}$' THEN v_rec.procurement_period
      ELSE '000000'
    END;
    v_bldg := COALESCE(
      NULLIF(upper(regexp_replace(trim(COALESCE(v_rec.building_code, '')), '[^A-Za-z0-9]+', '', 'g')), ''),
      public.fn_derive_building_short_code(v_rec.gedung_area, v_rec.divisi)
    );
    v_room := public.fn_normalize_room_code(COALESCE(v_rec.joined_room_code, v_rec.room_code));

    -- Pertahankan `machine_abbr` bila valid (AAA atau AAA-XX), kecuali belum sesuai inisial
    IF upper(trim(COALESCE(v_rec.machine_abbr, ''))) ~ '^[A-Z]{3}(-\d{2,})?$' THEN
      v_abbr := upper(trim(v_rec.machine_abbr));
    ELSE
      v_abbr := public.fn_generate_machine_abbr_v2(v_rec.asset_name, v_bldg, v_room, v_rec.id);
    END IF;

    v_new_code := public.fn_build_equipment_id_v2(v_seq, v_period, v_room, v_abbr, v_bldg);

    IF upper(trim(v_rec.asset_code)) IS DISTINCT FROM upper(trim(v_new_code))
       OR COALESCE(v_rec.machine_abbr, '') IS DISTINCT FROM v_abbr
       OR COALESCE(v_rec.room_code, '') IS DISTINCT FROM v_room
       OR COALESCE(v_rec.building_code, '') IS DISTINCT FROM v_bldg
       OR COALESCE(v_rec.procurement_period, '') IS DISTINCT FROM v_period
    THEN
      INSERT INTO _tmp_auto_reindex_v2 (asset_id, new_code, new_abbr, new_period, new_room, new_bldg)
      VALUES (v_rec.id, v_new_code, v_abbr, v_period, v_room, v_bldg);
    END IF;
  END LOOP;

  SELECT COUNT(*) INTO v_changed_count FROM _tmp_auto_reindex_v2;

  IF v_changed_count > 0 THEN
    UPDATE public.master_assets ma
    SET asset_code = '__REIDX__/' || ma.id::text
    FROM _tmp_auto_reindex_v2 t
    WHERE ma.id = t.asset_id;

    UPDATE public.master_assets ma
    SET
      asset_code = t.new_code,
      machine_abbr = t.new_abbr,
      equipment_prefix = t.new_abbr,
      procurement_period = t.new_period,
      room_code = t.new_room,
      building_code = t.new_bldg,
      updated_at = now()
    FROM _tmp_auto_reindex_v2 t
    WHERE ma.id = t.asset_id;

    UPDATE public.asset_specs sp
    SET id_mesin = t.new_code, updated_at = now()
    FROM _tmp_auto_reindex_v2 t
    WHERE sp.asset_id = t.asset_id;
  END IF;

  RETURN v_changed_count;
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. Perbarui `rpc_preview_master_autonumber` (`room` -> RM01 tanpa strip)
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
  v_seq integer;
  v_seq2 integer;
  v_prefix text;
  v_pad integer;
  v_building_id uuid;
BEGIN
  IF NOT public.is_authenticated_active() THEN
    RAISE EXCEPTION 'Akses ditolak: pengguna tidak terautentikasi.';
  END IF;

  IF v_entity = 'sparepart' THEN
    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(id_item, '^ITM-(\d+)$'))[1]::integer
        FROM public.master_spareparts
        WHERE id_item ~ '^ITM-\d+$'
      )
    ) INTO v_seq;

    SELECT sc.kode_prefix INTO v_prefix
    FROM public.sparepart_categories sc
    WHERE lower(trim(sc.kategori)) = lower(v_scope)
       OR upper(trim(sc.kode_prefix)) = upper(v_scope)
    LIMIT 1;

    v_prefix := COALESCE(NULLIF(upper(trim(v_prefix)), ''), NULLIF(upper(regexp_replace(v_scope, '[^A-Za-z]', '', 'g')), ''), 'SP');
    v_prefix := left(v_prefix, 4);

    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(upper(trim(part_code)), '^' || public.fn_escape_regex(v_prefix) || '-(\d+)$'))[1]::integer
        FROM public.master_spareparts
        WHERE upper(trim(part_code)) ~ ('^' || public.fn_escape_regex(v_prefix) || '-\d+$')
      )
    ) INTO v_seq2;

    RETURN jsonb_build_object(
      'id_item', public.fn_format_autonum('ITM', v_seq, 6),
      'part_code', public.fn_format_autonum(v_prefix, v_seq2, 3),
      'prefix', v_prefix
    );

  ELSIF v_entity = 'tool' THEN
    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(id_item, '^TLS-(\d+)$'))[1]::integer
        FROM public.tools_master
        WHERE id_item ~ '^TLS-\d+$'
      )
    ) INTO v_seq;

    SELECT sc.kode_prefix INTO v_prefix
    FROM public.sparepart_categories sc
    WHERE lower(trim(sc.kategori)) = lower(v_scope)
       OR upper(trim(sc.kode_prefix)) = upper(v_scope)
    LIMIT 1;

    v_prefix := COALESCE(NULLIF(upper(trim(v_prefix)), ''), 'ALT');

    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(upper(trim(kode_alat)), '^' || public.fn_escape_regex(v_prefix) || '-(\d+)$'))[1]::integer
        FROM public.tools_master
        WHERE upper(trim(kode_alat)) ~ ('^' || public.fn_escape_regex(v_prefix) || '-\d+$')
      )
    ) INTO v_seq2;

    RETURN jsonb_build_object(
      'id_item', public.fn_format_autonum('TLS', v_seq, 6),
      'kode_alat', public.fn_format_autonum(v_prefix, v_seq2, 3),
      'prefix', v_prefix
    );

  ELSIF v_entity = 'building' THEN
    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(building_code, '^GDG-(\d+)$'))[1]::integer
        FROM public.master_buildings
        WHERE building_code ~ '^GDG-\d+$'
      )
    ) INTO v_seq;
    RETURN jsonb_build_object('building_code', public.fn_format_autonum('GDG', v_seq, 2));

  ELSIF v_entity = 'area' THEN
    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(COALESCE(NULLIF(system_code, ''), area_code), '^ARE-(\d+)$'))[1]::integer
        FROM public.master_areas
        WHERE COALESCE(NULLIF(system_code, ''), area_code) ~ '^ARE-\d+$'
      )
    ) INTO v_seq;
    RETURN jsonb_build_object('system_code', public.fn_format_autonum('ARE', v_seq, 2));

  ELSIF v_entity = 'room' THEN
    BEGIN
      v_building_id := NULLIF(v_scope, '')::uuid;
    EXCEPTION WHEN OTHERS THEN
      SELECT id INTO v_building_id
      FROM public.master_buildings
      WHERE lower(trim(building_name)) = lower(v_scope)
      LIMIT 1;
    END;

    IF v_building_id IS NULL THEN
      RETURN jsonb_build_object('room_code', '');
    END IF;

    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(upper(trim(room_code)), '^RM-?(\d+)$'))[1]::integer
        FROM public.master_rooms
        WHERE parent_building_id = v_building_id
          AND upper(trim(room_code)) ~ '^RM-?\d+$'
      )
    ) INTO v_seq;

    RETURN jsonb_build_object(
      'room_code',
      'RM' || lpad(GREATEST(1, v_seq)::text, GREATEST(2, length(GREATEST(1, v_seq)::text)), '0')
    );

  ELSIF v_entity = 'technician' THEN
    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(tech_code, '^TEK-(\d+)$'))[1]::integer
        FROM public.technicians
        WHERE tech_code ~ '^TEK-\d+$'
      )
    ) INTO v_seq;
    RETURN jsonb_build_object('tech_code', public.fn_format_autonum('TEK', v_seq, 3));

  ELSIF v_entity = 'sparepart_category' THEN
    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(category_code, '^CAT-(\d+)$'))[1]::integer
        FROM public.sparepart_categories
        WHERE category_code ~ '^CAT-\d+$'
      )
    ) INTO v_seq;
    RETURN jsonb_build_object('category_code', public.fn_format_autonum('CAT', v_seq, 2));

  ELSIF v_entity = 'asset_category' THEN
    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(category_code, '^KPK-(\d+)$'))[1]::integer
        FROM public.asset_categories
        WHERE category_code ~ '^KPK-\d+$'
      )
    ) INTO v_seq;
    RETURN jsonb_build_object('category_code', public.fn_format_autonum('KPK', v_seq, 2));

  ELSIF v_entity = 'uom' THEN
    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(uom_code, '^UOM-(\d+)$'))[1]::integer
        FROM public.uom_units
        WHERE uom_code ~ '^UOM-\d+$'
      )
    ) INTO v_seq;
    RETURN jsonb_build_object('uom_code', public.fn_format_autonum('UOM', v_seq, 2));

  ELSIF v_entity = 'vendor' THEN
    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(vendor_code, '^VND-(\d+)$'))[1]::integer
        FROM public.vendors
        WHERE vendor_code ~ '^VND-\d+$'
      )
    ) INTO v_seq;
    RETURN jsonb_build_object('vendor_code', public.fn_format_autonum('VND', v_seq, 4));

  ELSIF v_entity = 'asset' THEN
    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(system_code, '^AST-(\d+)$'))[1]::integer
        FROM public.master_assets
        WHERE system_code ~ '^AST-\d+$'
      )
    ) INTO v_seq;

    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT DISTINCT (regexp_match(upper(trim(asset_code)), '^EQP/(\d+)/'))[1]::integer
        FROM public.master_assets
        WHERE upper(trim(asset_code)) ~ '^EQP/\d+/'
      )
    ) INTO v_seq2;

    v_pad := GREATEST(3, length(v_seq2::text));

    RETURN jsonb_build_object(
      'system_code', public.fn_format_autonum('AST', v_seq, 4),
      'next_eqp_seq', v_seq2,
      'next_eqp_seq_str', lpad(v_seq2::text, v_pad, '0')
    );
  END IF;

  RETURN '{}'::jsonb;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_preview_master_autonumber(text, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 7. Perbarui `rpc_save_asset_with_spec` untuk Format 7-Segmen (`RMXX` + Inisial + Posisi Fisik)
-- ----------------------------------------------------------------------------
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
  v_mode text := lower(trim(COALESCE(p_asset ->> 'numbering_mode', 'manual')));
  v_period text := trim(COALESCE(p_asset ->> 'procurement_period', ''));
  v_abbr text := upper(trim(COALESCE(p_asset ->> 'machine_abbr', '')));
  v_bldg_code text := upper(regexp_replace(trim(COALESCE(p_asset ->> 'building_code', '')), '[^A-Za-z0-9]+', '', 'g'));
  v_room_id uuid := NULLIF(trim(COALESCE(p_asset ->> 'room_id', '')), '')::uuid;
  v_room_code text := trim(COALESCE(p_asset ->> 'room_code', ''));
  v_room_name text := '';
  v_physical_pos text := trim(COALESCE(p_asset ->> 'physical_position', ''));
  v_system_code text;
  v_asset_code text := upper(trim(COALESCE(p_asset ->> 'asset_code', '')));
  v_id_equipment text := upper(trim(COALESCE(p_asset ->> 'id_equipment', '')));
  v_asset_name text := trim(COALESCE(p_asset ->> 'asset_name', ''));
  v_facility text;
  v_gedung text;
  v_divisi text;
  v_department text;
  v_lokasi text;
  v_area_id uuid := NULLIF(trim(COALESCE(p_asset ->> 'area_id', '')), '')::uuid;
  v_area_proses text := trim(COALESCE(p_asset ->> 'area_proses', ''));
  v_seq_sys integer;
  v_seq_eqp integer;
  v_mode_changed_from_auto boolean := false;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat menyimpan data Master Mesin.';
  END IF;

  IF v_asset_name = '' THEN
    RAISE EXCEPTION 'Nama mesin / equipment wajib diisi.';
  END IF;

  IF v_mode NOT IN ('manual', 'auto') THEN
    v_mode := 'manual';
  END IF;

  IF v_period !~ '^\d{6}$' THEN
    v_period := '000000';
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

  IF v_bldg_code = '' THEN
    v_bldg_code := public.fn_derive_building_short_code(v_gedung, v_divisi);
  END IF;

  -- Resolusi ruangan dari `room_id` bila dipilih di searchable combobox
  IF v_room_id IS NOT NULL THEN
    SELECT mr.room_code, mr.room_name, COALESCE(v_area_id, mr.area_id)
    INTO v_room_code, v_room_name, v_area_id
    FROM public.master_rooms mr
    WHERE mr.id = v_room_id;

    IF v_room_name <> '' AND v_area_proses = '' THEN
      v_area_proses := v_room_name;
    END IF;
  END IF;

  v_room_code := public.fn_normalize_room_code(v_room_code);

  IF v_mode = 'auto' THEN
    v_abbr := upper(regexp_replace(v_abbr, '[^A-Za-z0-9-]+', '', 'g'));
    v_abbr := trim(BOTH '-' FROM v_abbr);
    IF v_abbr !~ '^[A-Z]{3}(-\d{2,})?$' THEN
      v_abbr := public.fn_generate_machine_abbr_v2(v_asset_name, v_bldg_code, v_room_code, v_asset_id);
    END IF;
  ELSE
    v_abbr := upper(regexp_replace(v_abbr, '[^A-Za-z0-9-]+', '', 'g'));
    v_abbr := trim(BOTH '-' FROM v_abbr);
    IF v_abbr = '' THEN
      v_abbr := public.fn_generate_machine_abbr_v2(v_asset_name, v_bldg_code, v_room_code, v_asset_id);
    END IF;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('autonum:asset:system'));
  PERFORM pg_advisory_xact_lock(hashtext('autonum:asset:eqp'));

  IF v_asset_id IS NULL THEN
    SELECT public.fn_find_smallest_missing_seq(
      ARRAY(
        SELECT (regexp_match(system_code, '^AST-(\d+)$'))[1]::integer
        FROM public.master_assets
        WHERE system_code ~ '^AST-\d+$'
      )
    ) INTO v_seq_sys;
    v_system_code := public.fn_format_autonum('AST', v_seq_sys, 4);

    IF v_mode = 'auto' THEN
      SELECT public.fn_find_smallest_missing_seq(
        ARRAY(
          SELECT DISTINCT (regexp_match(upper(trim(asset_code)), '^EQP/(\d+)/'))[1]::integer
          FROM public.master_assets
          WHERE upper(trim(asset_code)) ~ '^EQP/\d+/'
        )
      ) INTO v_seq_eqp;
      v_asset_code := public.fn_build_equipment_id_v2(v_seq_eqp, v_period, v_room_code, v_abbr, v_bldg_code);
    ELSE
      IF v_asset_code = '' THEN
        SELECT public.fn_find_smallest_missing_seq(
          ARRAY(
            SELECT DISTINCT (regexp_match(upper(trim(asset_code)), '^EQP/(\d+)/'))[1]::integer
            FROM public.master_assets
            WHERE upper(trim(asset_code)) ~ '^EQP/\d+/'
          )
        ) INTO v_seq_eqp;
        v_asset_code := public.fn_build_equipment_id_v2(v_seq_eqp, v_period, v_room_code, v_abbr, v_bldg_code);
      END IF;

      IF EXISTS (
        SELECT 1 FROM public.master_assets
        WHERE upper(trim(asset_code)) = upper(trim(v_asset_code))
      ) THEN
        RAISE EXCEPTION 'ID Equipment "%" sudah digunakan oleh mesin lain. Gunakan ID yang unik.', v_asset_code;
      END IF;
    END IF;

    INSERT INTO public.master_assets (
      system_code,
      equipment_prefix,
      asset_code,
      asset_name,
      numbering_mode,
      procurement_period,
      machine_abbr,
      building_code,
      room_id,
      room_code,
      physical_position,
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
      v_abbr,
      v_asset_code,
      v_asset_name,
      v_mode,
      v_period,
      v_abbr,
      v_bldg_code,
      v_room_id,
      v_room_code,
      v_physical_pos,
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
      v_area_proses,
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

    v_mode_changed_from_auto := (v_existing.numbering_mode = 'auto' AND v_mode = 'manual');

    IF v_mode = 'auto' THEN
      v_asset_code := v_existing.asset_code;
    ELSE
      IF v_asset_code = '' THEN
        RAISE EXCEPTION 'ID Equipment wajib diisi pada mode Manual.';
      END IF;

      IF EXISTS (
        SELECT 1 FROM public.master_assets
        WHERE id <> v_asset_id
          AND upper(trim(asset_code)) = upper(trim(v_asset_code))
      ) THEN
        RAISE EXCEPTION 'ID Equipment "%" sudah digunakan oleh mesin lain. Gunakan ID yang unik.', v_asset_code;
      END IF;
    END IF;

    UPDATE public.master_assets
    SET
      equipment_prefix = v_abbr,
      asset_code = v_asset_code,
      asset_name = v_asset_name,
      numbering_mode = v_mode,
      procurement_period = v_period,
      machine_abbr = v_abbr,
      building_code = v_bldg_code,
      room_id = v_room_id,
      room_code = v_room_code,
      physical_position = v_physical_pos,
      facility = v_facility,
      area_zone = COALESCE(NULLIF(trim(COALESCE(p_asset ->> 'area_zone', '')), ''), v_gedung),
      category = COALESCE(NULLIF(trim(COALESCE(p_asset ->> 'category', '')), ''), v_divisi),
      status = COALESCE(NULLIF(trim(COALESCE(p_asset ->> 'status', '')), ''), status),
      divisi = v_divisi,
      department = v_department,
      gedung_area = v_gedung,
      lokasi = v_lokasi,
      area_id = COALESCE(v_area_id, area_id),
      area_proses = v_area_proses,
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

  IF v_mode = 'auto' OR v_mode_changed_from_auto THEN
    PERFORM public.fn_reindex_auto_assets();
    SELECT asset_code INTO v_asset_code
    FROM public.master_assets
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

-- ----------------------------------------------------------------------------
-- 8. Perbarui `rpc_toggle_asset_numbering_mode` & `rpc_migrate_legacy_asset_codes`
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_toggle_asset_numbering_mode(
  p_asset_id uuid,
  p_mode text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_mode text := lower(trim(COALESCE(p_mode, 'manual')));
  v_existing public.master_assets;
  v_bldg text;
  v_room text;
  v_row public.master_assets;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat mengubah mode penomoran mesin.';
  END IF;

  IF v_mode NOT IN ('manual', 'auto') THEN
    RAISE EXCEPTION 'Mode penomoran tidak valid. Gunakan "manual" atau "auto".';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('autonum:asset:eqp'));

  SELECT * INTO v_existing
  FROM public.master_assets
  WHERE id = p_asset_id
  FOR UPDATE;

  IF v_existing.id IS NULL THEN
    RAISE EXCEPTION 'Data mesin tidak ditemukan.';
  END IF;

  IF v_mode = 'auto' THEN
    v_bldg := COALESCE(
      NULLIF(upper(regexp_replace(trim(COALESCE(v_existing.building_code, '')), '[^A-Za-z0-9]+', '', 'g')), ''),
      public.fn_derive_building_short_code(v_existing.gedung_area, v_existing.divisi)
    );
    SELECT COALESCE(public.fn_normalize_room_code(mr.room_code), public.fn_normalize_room_code(v_existing.room_code))
    INTO v_room
    FROM public.master_assets a
    LEFT JOIN public.master_rooms mr ON mr.id = a.room_id
    WHERE a.id = p_asset_id;

    UPDATE public.master_assets
    SET
      numbering_mode = 'auto',
      procurement_period = CASE
        WHEN procurement_period ~ '^\d{6}$' THEN procurement_period
        ELSE '000000'
      END,
      building_code = v_bldg,
      room_code = v_room,
      machine_abbr = public.fn_generate_machine_abbr_v2(v_existing.asset_name, v_bldg, v_room, p_asset_id),
      updated_at = now()
    WHERE id = p_asset_id;
  ELSE
    UPDATE public.master_assets
    SET
      numbering_mode = 'manual',
      updated_at = now()
    WHERE id = p_asset_id;
  END IF;

  PERFORM public.fn_reindex_auto_assets();

  SELECT * INTO v_row
  FROM public.master_assets
  WHERE id = p_asset_id;

  RETURN to_jsonb(v_row);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_toggle_asset_numbering_mode(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.rpc_migrate_legacy_asset_codes(
  p_only_non_eqp boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_used_seqs integer[];
  v_rec record;
  v_seq integer;
  v_abbr text;
  v_period text;
  v_room text;
  v_bldg text;
  v_new_code text;
  v_migrated integer := 0;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat mengonversi format ID Equipment.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('autonum:asset:eqp'));

  -- Kumpulkan nomor urut XXX yang sudah dipakai format 7-segmen baru
  SELECT COALESCE(
    ARRAY(
      SELECT DISTINCT (regexp_match(upper(trim(asset_code)), '^EQP/(\d+)/'))[1]::integer
      FROM public.master_assets
      WHERE upper(trim(asset_code)) ~ '^EQP/\d{3,}/\d{6}/RM\d{2,}/[A-Z0-9-]+/ME/[A-Z0-9]+$'
    ),
    ARRAY[]::integer[]
  ) INTO v_used_seqs;

  FOR v_rec IN
    SELECT
      a.id, a.asset_code, a.legacy_machine_id, a.asset_name,
      a.procurement_period, a.room_id, a.room_code, a.building_code, a.gedung_area, a.divisi,
      mr.room_code AS joined_room_code
    FROM public.master_assets a
    LEFT JOIN public.master_rooms mr ON mr.id = a.room_id
    WHERE (NOT p_only_non_eqp)
       OR (upper(trim(a.asset_code)) !~ '^EQP/\d{3,}/\d{6}/RM\d{2,}/[A-Z0-9-]+/ME/[A-Z0-9]+$')
    ORDER BY a.created_at ASC, a.id ASC
    FOR UPDATE OF a
  LOOP
    v_seq := public.fn_find_smallest_missing_seq(v_used_seqs);
    v_used_seqs := array_append(v_used_seqs, v_seq);

    v_period := CASE
      WHEN COALESCE(v_rec.procurement_period, '') ~ '^\d{6}$' THEN v_rec.procurement_period
      ELSE '000000'
    END;
    v_bldg := COALESCE(
      NULLIF(upper(regexp_replace(trim(COALESCE(v_rec.building_code, '')), '[^A-Za-z0-9]+', '', 'g')), ''),
      public.fn_derive_building_short_code(v_rec.gedung_area, v_rec.divisi)
    );
    v_room := public.fn_normalize_room_code(COALESCE(v_rec.joined_room_code, v_rec.room_code));
    v_abbr := public.fn_generate_machine_abbr_v2(v_rec.asset_name, v_bldg, v_room, v_rec.id);
    v_new_code := public.fn_build_equipment_id_v2(v_seq, v_period, v_room, v_abbr, v_bldg);

    UPDATE public.master_assets
    SET
      legacy_machine_id = COALESCE(NULLIF(trim(legacy_machine_id), ''), v_rec.asset_code),
      asset_code = v_new_code,
      machine_abbr = v_abbr,
      equipment_prefix = v_abbr,
      procurement_period = v_period,
      room_code = v_room,
      building_code = v_bldg,
      numbering_mode = 'manual',
      updated_at = now()
    WHERE id = v_rec.id;

    UPDATE public.asset_specs
    SET id_mesin = v_new_code, updated_at = now()
    WHERE asset_id = v_rec.id;

    v_migrated := v_migrated + 1;
  END LOOP;

  PERFORM public.fn_reindex_auto_assets();

  RETURN jsonb_build_object('migrated_count', v_migrated);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_migrate_legacy_asset_codes(boolean) TO authenticated;

-- ----------------------------------------------------------------------------
-- 9. Perbarui `rpc_get_asset_for_qr_report` agar mengembalikan ruangan & posisi fisik
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.rpc_get_asset_for_qr_report(text);

CREATE OR REPLACE FUNCTION public.rpc_get_asset_for_qr_report(
  p_asset_code text
)
RETURNS TABLE (
  id uuid,
  asset_code text,
  asset_name text,
  lokasi text,
  gedung_area text,
  divisi text,
  status text,
  room_code text,
  room_name text,
  physical_position text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    a.id,
    a.asset_code,
    a.asset_name,
    a.lokasi,
    a.gedung_area,
    a.divisi,
    a.status,
    COALESCE(mr.room_code, a.room_code, 'RM00') AS room_code,
    COALESCE(mr.room_name, a.area_proses, '') AS room_name,
    COALESCE(a.physical_position, '') AS physical_position
  FROM public.master_assets a
  LEFT JOIN public.master_rooms mr ON mr.id = a.room_id
  WHERE COALESCE(a.status, 'Active') <> 'Disposed'
    AND (
      upper(trim(a.asset_code)) = upper(trim(COALESCE(p_asset_code, '')))
      OR upper(trim(COALESCE(a.legacy_machine_id, ''))) = upper(trim(COALESCE(p_asset_code, '')))
      OR upper(trim(COALESCE(a.id_equipment, ''))) = upper(trim(COALESCE(p_asset_code, '')))
      OR a.id::text = trim(COALESCE(p_asset_code, ''))
    )
  ORDER BY
    CASE WHEN upper(trim(a.asset_code)) = upper(trim(COALESCE(p_asset_code, ''))) THEN 0 ELSE 1 END
  LIMIT 1;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_get_asset_for_qr_report(text) TO anon, authenticated;

-- Publikasikan `master_machine_initials` ke Supabase Realtime
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'master_machine_initials'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.master_machine_initials;
    END IF;
  END IF;
END $$;

COMMIT;
