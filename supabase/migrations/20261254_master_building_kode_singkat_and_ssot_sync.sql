-- ============================================================================
-- MTCCore LBI — Single Source of Truth Master Gedung (`kode_singkat`) & Relasi UUID
-- Cakupan:
--   1. Tambah kolom eksplisit `kode_singkat` pada `public.master_buildings`
--      (backfill otomatis dari `fn_derive_building_short_code(building_name)`)
--      sehingga segmen akhir `/GEDUNG` pada ID Equipment (`EQP/.../ME/GEDUNG`)
--      diambil 100% langsung dari field `kode_singkat` milik Gedung (UUID) di DB.
--   2. Perbarui `rpc_save_master_building` & `rpc_delete_master_building`:
--      - Simpan & sinkronkan `kode_singkat` ke `master_rooms.building_code` dan
--        `master_assets.building_code` (berdasarkan `building_id` UUID).
--      - Lindungi penghapusan gedung yang masih dipakai oleh `master_assets`.
--   3. Perbarui `rpc_save_master_room` agar memakai `master_buildings.kode_singkat`
--      dan ikut sinkronkan `master_assets.building_id` saat ruangan dipindah gedung.
--   4. Tambah `fn_generate_machine_abbr_v3` berbasis `(building_id, room_id)` UUID
--      agar gedung dengan `kode_singkat` mirip/sama tidak bentrok nomor kembar.
--   5. Perbarui `rpc_save_asset_with_spec`, `fn_reindex_auto_assets`,
--      `rpc_toggle_asset_numbering_mode`, `rpc_migrate_legacy_asset_codes`, dan
--      `rpc_get_public_pm_qr_schedule` agar memakai relasi UUID `building_id`
--      dan `master_buildings.kode_singkat` secara konsisten.
-- Idempoten & non-destruktif.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Kolom `kode_singkat` pada `public.master_buildings` + Backfill & Indeks
-- ----------------------------------------------------------------------------
ALTER TABLE public.master_buildings
  ADD COLUMN IF NOT EXISTS kode_singkat text NOT NULL DEFAULT '';

UPDATE public.master_buildings
SET kode_singkat = public.fn_derive_building_short_code(building_name)
WHERE trim(COALESCE(kode_singkat, '')) = '';

CREATE INDEX IF NOT EXISTS idx_master_buildings_active_sort
  ON public.master_buildings (is_active, sort_order, building_code);

CREATE OR REPLACE FUNCTION public.fn_resolve_building_kode_singkat(
  p_building_id uuid,
  p_fallback_gedung text DEFAULT '',
  p_divisi text DEFAULT ''
)
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  v_short text;
  v_name text;
BEGIN
  IF p_building_id IS NOT NULL THEN
    SELECT
      upper(regexp_replace(trim(COALESCE(mb.kode_singkat, '')), '[^A-Za-z0-9]+', '', 'g')),
      mb.building_name
    INTO v_short, v_name
    FROM public.master_buildings mb
    WHERE mb.id = p_building_id;

    IF v_short IS NOT NULL AND v_short <> '' THEN
      RETURN left(v_short, 10);
    END IF;
    IF v_name IS NOT NULL AND trim(v_name) <> '' THEN
      RETURN public.fn_derive_building_short_code(v_name, p_divisi);
    END IF;
  END IF;

  RETURN public.fn_derive_building_short_code(p_fallback_gedung, p_divisi);
END;
$$;

REVOKE ALL ON FUNCTION public.fn_resolve_building_kode_singkat(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_resolve_building_kode_singkat(uuid, text, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 2. Helper Singkatan Mesin v3: Relasi Ketat UUID `(building_id, room_id)`
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_generate_machine_abbr_v3(
  p_name text,
  p_building_id uuid DEFAULT NULL,
  p_room_id uuid DEFAULT NULL,
  p_building_code text DEFAULT '',
  p_room_code text DEFAULT 'RM00',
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

  IF v_num_str IS NOT NULL THEN
    RETURN v_initial || '-' || v_num_str;
  END IF;

  -- Cek nomor kembar di Gedung + Ruangan yang sama menggunakan UUID terlebih dahulu
  IF p_room_id IS NOT NULL OR (p_building_id IS NOT NULL AND v_room <> 'RM00') OR (v_bldg <> '' AND v_room <> 'RM00') THEN
    SELECT EXISTS (
      SELECT 1 FROM public.master_assets a
      WHERE (p_exclude_asset_id IS NULL OR a.id <> p_exclude_asset_id)
        AND (
          (p_room_id IS NOT NULL AND a.room_id = p_room_id)
          OR (
            p_room_id IS NULL
            AND p_building_id IS NOT NULL
            AND a.building_id = p_building_id
            AND public.fn_normalize_room_code(a.room_code) = v_room
          )
          OR (
            p_room_id IS NULL
            AND p_building_id IS NULL
            AND upper(trim(a.building_code)) = v_bldg
            AND public.fn_normalize_room_code(a.room_code) = v_room
          )
        )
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
          WHERE (p_exclude_asset_id IS NULL OR a.id <> p_exclude_asset_id)
            AND (
              (p_room_id IS NOT NULL AND a.room_id = p_room_id)
              OR (
                p_room_id IS NULL
                AND p_building_id IS NOT NULL
                AND a.building_id = p_building_id
                AND public.fn_normalize_room_code(a.room_code) = v_room
              )
              OR (
                p_room_id IS NULL
                AND p_building_id IS NULL
                AND upper(trim(a.building_code)) = v_bldg
                AND public.fn_normalize_room_code(a.room_code) = v_room
              )
            )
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

  RETURN v_initial;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_generate_machine_abbr_v3(text, uuid, uuid, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_generate_machine_abbr_v3(text, uuid, uuid, text, text, uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. Perbarui `fn_reindex_auto_assets`: Ambil `/GEDUNG` dari `master_buildings.kode_singkat`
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
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat menjalankan re-index mesin.';
  END IF;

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
      a.machine_abbr, a.building_id, a.room_id, a.room_code, a.building_code, a.gedung_area, a.divisi,
      mr.room_code AS joined_room_code,
      mb.kode_singkat AS joined_bldg_short,
      mb.building_name AS joined_bldg_name
    FROM public.master_assets a
    LEFT JOIN public.master_rooms mr ON mr.id = a.room_id
    LEFT JOIN public.master_buildings mb ON mb.id = a.building_id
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
      NULLIF(upper(regexp_replace(trim(COALESCE(v_rec.joined_bldg_short, '')), '[^A-Za-z0-9]+', '', 'g')), ''),
      CASE
        WHEN NULLIF(trim(COALESCE(v_rec.joined_bldg_name, '')), '') IS NOT NULL
          THEN public.fn_derive_building_short_code(v_rec.joined_bldg_name, v_rec.divisi)
        ELSE NULL
      END,
      NULLIF(upper(regexp_replace(trim(COALESCE(v_rec.building_code, '')), '[^A-Za-z0-9]+', '', 'g')), ''),
      public.fn_derive_building_short_code(v_rec.gedung_area, v_rec.divisi)
    );
    v_room := public.fn_normalize_room_code(COALESCE(v_rec.joined_room_code, v_rec.room_code));

    IF upper(trim(COALESCE(v_rec.machine_abbr, ''))) ~ '^[A-Z]{3}(-\d{2,})?$' THEN
      v_abbr := upper(trim(v_rec.machine_abbr));
    ELSE
      v_abbr := public.fn_generate_machine_abbr_v3(
        v_rec.asset_name,
        v_rec.building_id,
        v_rec.room_id,
        v_bldg,
        v_room,
        v_rec.id
      );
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

REVOKE ALL ON FUNCTION public.fn_reindex_auto_assets() FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 4. Perbarui `rpc_save_master_building` & `rpc_delete_master_building`
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_save_master_building(p_building jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid := NULLIF(trim(COALESCE(p_building ->> 'id', '')), '')::uuid;
  v_name text := trim(COALESCE(p_building ->> 'building_name', ''));
  v_kode_singkat text := upper(regexp_replace(trim(COALESCE(p_building ->> 'kode_singkat', '')), '[^A-Za-z0-9]+', '', 'g'));
  v_group text;
  v_seq integer;
  v_code text;
  v_row public.master_buildings;
  v_assets_updated boolean := false;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat mengelola Master Gedung.';
  END IF;

  IF v_name = '' THEN
    RAISE EXCEPTION 'Nama gedung wajib diisi.';
  END IF;

  IF v_kode_singkat = '' THEN
    v_kode_singkat := public.fn_derive_building_short_code(v_name);
  ELSE
    v_kode_singkat := left(v_kode_singkat, 10);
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
      building_code, kode_singkat, building_name, facility_group, description, sort_order, is_active, updated_at
    ) VALUES (
      v_code,
      v_kode_singkat,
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
      kode_singkat = v_kode_singkat,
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
    SET building_code = v_kode_singkat, updated_at = now()
    WHERE parent_building_id = v_id
      AND building_code IS DISTINCT FROM v_kode_singkat;

    UPDATE public.master_assets
    SET building_code = v_kode_singkat, updated_at = now()
    WHERE building_id = v_id
      AND building_code IS DISTINCT FROM v_kode_singkat;

    IF FOUND THEN
      v_assets_updated := true;
    END IF;

    IF v_assets_updated AND EXISTS (
      SELECT 1 FROM public.master_assets
      WHERE building_id = v_id AND numbering_mode = 'auto'
    ) THEN
      PERFORM public.fn_reindex_auto_assets();
    END IF;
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
DECLARE
  v_asset_count integer;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat menghapus Master Gedung.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.master_rooms WHERE parent_building_id = p_id) THEN
    RAISE EXCEPTION 'Gedung tidak dapat dihapus karena masih memiliki data Ruangan / Area.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.master_areas WHERE building_id = p_id) THEN
    RAISE EXCEPTION 'Gedung tidak dapat dihapus karena masih memiliki data Area.';
  END IF;

  SELECT COUNT(*) INTO v_asset_count
  FROM public.master_assets
  WHERE building_id = p_id;

  IF v_asset_count > 0 THEN
    RAISE EXCEPTION 'Gedung tidak dapat dihapus karena masih digunakan oleh % data Mesin / Aset. Pindahkan mesin atau nonaktifkan status gedung terlebih dahulu.', v_asset_count;
  END IF;

  DELETE FROM public.master_buildings WHERE id = p_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_delete_master_building(uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. Perbarui `rpc_save_master_room`: Pakai `master_buildings.kode_singkat` & Sinkron Aset
-- ----------------------------------------------------------------------------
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
  v_building_short text;
  v_building_code text;
  v_existing record;
  v_old_building_id uuid;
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

  SELECT building_name, kode_singkat
  INTO v_building_name, v_building_short
  FROM public.master_buildings
  WHERE id = v_building_id;

  IF v_building_id IS NULL OR v_building_name IS NULL THEN
    RAISE EXCEPTION 'Gedung induk wajib dipilih terlebih dahulu.';
  END IF;

  v_building_code := COALESCE(
    NULLIF(upper(regexp_replace(trim(COALESCE(v_building_short, '')), '[^A-Za-z0-9]+', '', 'g')), ''),
    public.fn_derive_building_short_code(v_building_name)
  );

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

    v_old_building_id := v_existing.parent_building_id;

    IF v_old_building_id IS DISTINCT FROM v_building_id THEN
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

    UPDATE public.master_assets
    SET
      room_code = v_code,
      building_id = v_building_id,
      building_code = v_building_code,
      updated_at = now()
    WHERE room_id = v_id
      AND (
        room_code IS DISTINCT FROM v_code
        OR building_id IS DISTINCT FROM v_building_id
        OR building_code IS DISTINCT FROM v_building_code
      );

    IF FOUND THEN
      PERFORM public.fn_reindex_auto_assets();
    END IF;

    IF v_old_building_id IS NOT NULL AND v_old_building_id IS DISTINCT FROM v_building_id THEN
      PERFORM public.fn_reindex_master_rooms(v_old_building_id);
    END IF;

    SELECT * INTO v_row
    FROM public.master_rooms
    WHERE id = v_id;
  END IF;

  RETURN to_jsonb(v_row);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_save_master_room(jsonb) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. Perbarui `rpc_save_asset_with_spec`: `/GEDUNG` langsung dari `master_buildings.kode_singkat`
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
  v_building_id uuid := NULLIF(trim(COALESCE(p_asset ->> 'building_id', '')), '')::uuid;
  v_building_name text := '';
  v_building_short text := '';
  v_bldg_code text := upper(regexp_replace(trim(COALESCE(p_asset ->> 'building_code', '')), '[^A-Za-z0-9]+', '', 'g'));
  v_room_id uuid := NULLIF(trim(COALESCE(p_asset ->> 'room_id', '')), '')::uuid;
  v_room_code text := trim(COALESCE(p_asset ->> 'room_code', ''));
  v_room_name text := '';
  v_room_building_id uuid := NULL;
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

  IF v_building_id IS NOT NULL THEN
    SELECT mb.building_name, mb.kode_singkat
    INTO v_building_name, v_building_short
    FROM public.master_buildings mb
    WHERE mb.id = v_building_id;

    IF v_building_name IS NULL OR v_building_name = '' THEN
      RAISE EXCEPTION 'Gedung yang dipilih tidak ditemukan pada Master Gedung.';
    END IF;
  END IF;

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

  -- Resolusi ruangan dari `room_id` + validasi relasi UUID Gedung -> Ruangan
  IF v_room_id IS NOT NULL THEN
    SELECT mr.room_code, mr.room_name, mr.parent_building_id, COALESCE(v_area_id, mr.area_id)
    INTO v_room_code, v_room_name, v_room_building_id, v_area_id
    FROM public.master_rooms mr
    WHERE mr.id = v_room_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Ruangan / Area yang dipilih tidak ditemukan pada Master Ruangan.';
    END IF;

    IF v_building_id IS NOT NULL AND v_room_building_id IS NOT NULL AND v_room_building_id <> v_building_id THEN
      RAISE EXCEPTION 'Kombinasi Gedung & Ruangan tidak sesuai: ruangan "%" tidak terdaftar pada gedung yang dipilih.', v_room_name;
    END IF;

    IF v_building_id IS NULL AND v_room_building_id IS NOT NULL THEN
      v_building_id := v_room_building_id;
      SELECT mb.building_name, mb.kode_singkat
      INTO v_building_name, v_building_short
      FROM public.master_buildings mb
      WHERE mb.id = v_building_id;
    END IF;

    IF v_room_name <> '' AND v_area_proses = '' THEN
      v_area_proses := v_room_name;
    END IF;
  END IF;

  -- Selalu ambil segmen /GEDUNG langsung dari `master_buildings.kode_singkat` bila `building_id` dipilih
  IF v_building_id IS NOT NULL THEN
    v_bldg_code := COALESCE(
      NULLIF(upper(regexp_replace(trim(COALESCE(v_building_short, '')), '[^A-Za-z0-9]+', '', 'g')), ''),
      public.fn_derive_building_short_code(v_building_name, v_divisi)
    );
  ELSIF v_bldg_code = '' THEN
    v_bldg_code := public.fn_derive_building_short_code(v_gedung, v_divisi);
  END IF;

  v_room_code := public.fn_normalize_room_code(v_room_code);

  IF v_mode = 'auto' THEN
    v_abbr := upper(regexp_replace(v_abbr, '[^A-Za-z0-9-]+', '', 'g'));
    v_abbr := trim(BOTH '-' FROM v_abbr);
    IF v_abbr !~ '^[A-Z]{3}(-\d{2,})?$' THEN
      v_abbr := public.fn_generate_machine_abbr_v3(
        v_asset_name, v_building_id, v_room_id, v_bldg_code, v_room_code, v_asset_id
      );
    END IF;
  ELSE
    v_abbr := upper(regexp_replace(v_abbr, '[^A-Za-z0-9-]+', '', 'g'));
    v_abbr := trim(BOTH '-' FROM v_abbr);
    IF v_abbr = '' THEN
      v_abbr := public.fn_generate_machine_abbr_v3(
        v_asset_name, v_building_id, v_room_id, v_bldg_code, v_room_code, v_asset_id
      );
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
      building_id,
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
      v_building_id,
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
      building_id = COALESCE(v_building_id, building_id),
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
-- 7. Perbarui `rpc_toggle_asset_numbering_mode` & `rpc_migrate_legacy_asset_codes`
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
    v_bldg := public.fn_resolve_building_kode_singkat(
      v_existing.building_id,
      COALESCE(NULLIF(trim(v_existing.building_code), ''), v_existing.gedung_area),
      v_existing.divisi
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
      machine_abbr = public.fn_generate_machine_abbr_v3(
        v_existing.asset_name,
        v_existing.building_id,
        v_existing.room_id,
        v_bldg,
        v_room,
        p_asset_id
      ),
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
      a.procurement_period, a.building_id, a.room_id, a.room_code, a.building_code, a.gedung_area, a.divisi,
      mr.room_code AS joined_room_code,
      mb.kode_singkat AS joined_bldg_short,
      mb.building_name AS joined_bldg_name
    FROM public.master_assets a
    LEFT JOIN public.master_rooms mr ON mr.id = a.room_id
    LEFT JOIN public.master_buildings mb ON mb.id = a.building_id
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
      NULLIF(upper(regexp_replace(trim(COALESCE(v_rec.joined_bldg_short, '')), '[^A-Za-z0-9]+', '', 'g')), ''),
      CASE
        WHEN NULLIF(trim(COALESCE(v_rec.joined_bldg_name, '')), '') IS NOT NULL
          THEN public.fn_derive_building_short_code(v_rec.joined_bldg_name, v_rec.divisi)
        ELSE NULL
      END,
      NULLIF(upper(regexp_replace(trim(COALESCE(v_rec.building_code, '')), '[^A-Za-z0-9]+', '', 'g')), ''),
      public.fn_derive_building_short_code(v_rec.gedung_area, v_rec.divisi)
    );
    v_room := public.fn_normalize_room_code(COALESCE(v_rec.joined_room_code, v_rec.room_code));
    v_abbr := public.fn_generate_machine_abbr_v3(
      v_rec.asset_name, v_rec.building_id, v_rec.room_id, v_bldg, v_room, v_rec.id
    );
    v_new_code := public.fn_build_equipment_id_v2(v_seq, v_period, v_room, v_abbr, v_bldg);

    UPDATE public.master_assets
    SET
      legacy_machine_id = COALESCE(NULLIF(trim(COALESCE(legacy_machine_id, '')), ''), v_rec.asset_code),
      asset_code = v_new_code,
      numbering_mode = 'manual',
      procurement_period = v_period,
      machine_abbr = v_abbr,
      equipment_prefix = v_abbr,
      room_code = v_room,
      building_code = v_bldg,
      updated_at = now()
    WHERE id = v_rec.id;

    UPDATE public.asset_specs
    SET id_mesin = v_new_code, updated_at = now()
    WHERE asset_id = v_rec.id;

    v_migrated := v_migrated + 1;
  END LOOP;

  RETURN jsonb_build_object('migrated_count', v_migrated);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_migrate_legacy_asset_codes(boolean) TO authenticated;

-- ----------------------------------------------------------------------------
-- 8. Perbarui `rpc_get_public_pm_qr_schedule`: Prioritaskan relasi `a.building_id` (UUID)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_get_public_pm_qr_schedule(p_kode text, p_year integer DEFAULT NULL::integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_clean_kode text;
  v_monitor record;
  v_wib_today date;
  v_eff_year integer;
  v_bldg_id uuid := NULL;
  v_bldg_name text := NULL;
  v_bldg_group text := NULL;
  v_room_id uuid := NULL;
  v_room_code text := NULL;
  v_room_name text := NULL;
  v_assets jsonb;
  v_plans jsonb;
  v_histories jsonb;
  v_revisions jsonb;
BEGIN
  v_clean_kode := btrim(COALESCE(p_kode, ''));
  v_wib_today := (now() AT TIME ZONE 'Asia/Jakarta')::date;

  IF v_clean_kode = '' THEN
    RETURN jsonb_build_object('found', false, 'is_active', false, 'server_wib_date', v_wib_today);
  END IF;

  SELECT
    m.id, m.kode, m.nama, m.periode_type, m.periode, m.tahun, m.bulan,
    m.lokasi, m.building_id, m.room_id, m.area_label, m.mode, m.boleh_ganti_mode, m.is_active
  INTO v_monitor
  FROM public.pm_qr_monitors m
  WHERE lower(m.kode) = lower(v_clean_kode)
  LIMIT 1;

  IF v_monitor.id IS NULL THEN
    RETURN jsonb_build_object('found', false, 'is_active', false, 'server_wib_date', v_wib_today);
  END IF;

  IF NOT v_monitor.is_active THEN
    RETURN jsonb_build_object(
      'found', true,
      'is_active', false,
      'server_wib_date', v_wib_today,
      'monitor', to_jsonb(v_monitor)
    );
  END IF;

  IF v_monitor.periode_type = 'pilih_bulan' AND v_monitor.tahun IS NOT NULL THEN
    v_eff_year := v_monitor.tahun;
  ELSE
    v_eff_year := COALESCE(p_year, EXTRACT(YEAR FROM v_wib_today)::integer);
    IF v_eff_year < 2024 THEN v_eff_year := 2024; END IF;
    IF v_eff_year > 2030 THEN v_eff_year := 2030; END IF;
  END IF;

  IF v_monitor.building_id IS NOT NULL THEN
    SELECT id, building_name, facility_group
    INTO v_bldg_id, v_bldg_name, v_bldg_group
    FROM public.master_buildings
    WHERE id = v_monitor.building_id;
  END IF;

  IF v_monitor.room_id IS NOT NULL THEN
    SELECT id, room_code, room_name
    INTO v_room_id, v_room_code, v_room_name
    FROM public.master_rooms
    WHERE id = v_monitor.room_id;
  END IF;

  WITH scoped_assets AS (
    SELECT
      a.id,
      a.asset_code,
      a.asset_name,
      a.building_id,
      COALESCE(mb.kode_singkat, a.building_code, '') AS eff_building_code,
      a.facility,
      COALESCE(a.area_zone, '') AS area_zone,
      COALESCE(a.category, '') AS category,
      COALESCE(a.status, 'Operasional') AS status,
      COALESCE(a.divisi, 'Mesin Produksi') AS divisi,
      COALESCE(a.gedung_area, 'LBI 1') AS gedung_area,
      COALESCE(a.lokasi, 'Mesin LBI 1') AS lokasi,
      a.room_id,
      COALESCE(r.room_code, a.room_code, 'RM00') AS eff_room_code,
      COALESCE(a.area_proses, '') AS area_proses,
      a.no_urut_pm,
      COALESCE(a.sort_order, a.no_urut_pm) AS eff_sort_order,
      COALESCE(a.sort_order, a.no_urut_pm, 999999) AS sort_key,
      COALESCE(a.id_equipment, '') AS id_equipment,
      a.tgl_nonaktif_pm,
      COALESCE(a.ikut_pm, true) AS ikut_pm,
      a.tgl_disposan,
      a.updated_at,
      r.id AS joined_room_id,
      r.room_code AS joined_room_code,
      r.room_name AS joined_room_name,
      r.parent_building_id AS joined_room_bldg_id,
      COALESCE(r.building_code, '') AS joined_room_bldg
    FROM public.master_assets a
    LEFT JOIN public.master_rooms r ON r.id = a.room_id
    LEFT JOIN public.master_buildings mb ON mb.id = a.building_id
    WHERE COALESCE(a.status, 'Operasional') <> 'Disposed'
      AND (
        (
          v_monitor.building_id IS NULL
          AND lower(COALESCE(v_monitor.lokasi, 'semua lokasi')) LIKE 'semua lokasi%'
        )
        OR (
          v_bldg_id IS NOT NULL AND (
            a.building_id = v_bldg_id
            OR (a.building_id IS NULL AND r.parent_building_id = v_bldg_id)
            OR (
              a.building_id IS NULL
              AND r.parent_building_id IS NULL
              AND lower(COALESCE(a.gedung_area, '')) = lower(COALESCE(v_bldg_name, ''))
            )
          )
        )
        OR (
          v_bldg_id IS NULL AND v_monitor.lokasi IS NOT NULL AND (
            lower(COALESCE(a.lokasi, '')) = lower(v_monitor.lokasi)
            OR lower(COALESCE(a.gedung_area, '')) = lower(v_monitor.lokasi)
            OR lower(COALESCE(a.facility, '')) = lower(v_monitor.lokasi)
          )
        )
      )
      AND (
        v_monitor.room_id IS NULL
        OR a.room_id = v_monitor.room_id
        OR (
          v_room_id IS NOT NULL
          AND a.room_id IS NULL
          AND (
            lower(COALESCE(a.room_code, '')) = lower(COALESCE(v_room_code, ''))
            OR lower(COALESCE(a.area_proses, '')) = lower(COALESCE(v_room_name, ''))
          )
        )
      )
  )
  SELECT
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', sa.id,
            'asset_code', sa.asset_code,
            'asset_name', sa.asset_name,
            'building_id', sa.building_id,
            'building_code', sa.eff_building_code,
            'facility', sa.facility,
            'area_zone', sa.area_zone,
            'category', sa.category,
            'status', sa.status,
            'divisi', sa.divisi,
            'gedung_area', sa.gedung_area,
            'lokasi', sa.lokasi,
            'room_id', sa.room_id,
            'room_code', sa.eff_room_code,
            'area_proses', sa.area_proses,
            'no_urut_pm', sa.no_urut_pm,
            'sort_order', sa.eff_sort_order,
            'id_equipment', sa.id_equipment,
            'tgl_nonaktif_pm', sa.tgl_nonaktif_pm,
            'catatan_pm', '',
            'ikut_pm', sa.ikut_pm,
            'tgl_disposan', sa.tgl_disposan,
            'ket_disposan', '',
            'updated_at', sa.updated_at,
            'master_rooms', CASE
              WHEN sa.joined_room_id IS NOT NULL THEN jsonb_build_object(
                'id', sa.joined_room_id,
                'room_code', sa.joined_room_code,
                'room_name', sa.joined_room_name,
                'parent_building_id', sa.joined_room_bldg_id,
                'building_code', sa.joined_room_bldg
              )
              ELSE NULL
            END
          )
          ORDER BY sa.sort_key, sa.asset_code
        )
        FROM scoped_assets sa
      ),
      '[]'::jsonb
    ),
    COALESCE(
      (
        SELECT jsonb_agg(jsonb_build_object(
          'id', p.id,
          'plan_code', p.plan_code,
          'asset_id', p.asset_id,
          'lokasi', p.lokasi,
          'mesin', p.mesin,
          'frekuensi', p.frekuensi,
          'hari_pelaksanaan', COALESCE(p.hari_pelaksanaan, ''),
          'mulai_plan', p.mulai_plan,
          'akhir_plan', p.akhir_plan,
          'catatan', COALESCE(p.catatan, ''),
          'is_active', p.is_active,
          'updated_at', p.updated_at
        ))
        FROM public.pm_plans p
        WHERE p.is_active = true
          AND COALESCE(p.is_deleted, false) = false
          AND EXISTS (
            SELECT 1 FROM scoped_assets sa
            WHERE p.asset_id = sa.id
               OR (p.asset_id IS NULL AND lower(p.lokasi) = lower(sa.lokasi) AND lower(p.mesin) = lower(sa.asset_name))
          )
      ),
      '[]'::jsonb
    ),
    COALESCE(
      (
        SELECT jsonb_agg(jsonb_build_object(
          'id', h.id,
          'history_code', h.history_code,
          'plan_id', h.plan_id,
          'asset_id', h.asset_id,
          'lokasi', h.lokasi,
          'mesin', h.mesin,
          'tanggal', h.tanggal,
          'shift', h.shift,
          'teknisi_1', '',
          'teknisi_2', '',
          'teknisi_3', '',
          'frekuensi', h.frekuensi,
          'masuk_periode', COALESCE(h.masuk_periode, ''),
          'catatan', '',
          'hasil', h.hasil,
          'detail_cek', '[]'::jsonb,
          'foto_path', '',
          'foto_url', '',
          'work_order_id', NULL,
          'no_wo', '',
          'status', COALESCE(h.status, 'SUBMITTED'),
          'created_by_name', '',
          'created_at', h.created_at
        ) ORDER BY h.tanggal DESC)
        FROM public.pm_histories h
        WHERE COALESCE(h.status, 'SUBMITTED') <> 'DRAFT'
          AND h.tanggal >= make_date(v_eff_year - 1, 12, 1)
          AND h.tanggal <= make_date(v_eff_year + 1, 1, 31)
          AND EXISTS (
            SELECT 1 FROM scoped_assets sa
            WHERE h.asset_id = sa.id
               OR (h.asset_id IS NULL AND lower(h.lokasi) = lower(sa.lokasi) AND lower(h.mesin) = lower(sa.asset_name))
          )
      ),
      '[]'::jsonb
    ),
    COALESCE(
      (
        SELECT jsonb_agg(jsonb_build_object(
          'id', rv.id,
          'revision_code', rv.revision_code,
          'plan_id', rv.plan_id,
          'asset_id', rv.asset_id,
          'lokasi', rv.lokasi,
          'mesin', rv.mesin,
          'frekuensi', rv.frekuensi,
          'tgl_dalam_jendela', rv.tgl_dalam_jendela,
          'tgl_revisi', rv.tgl_revisi,
          'status_manual', rv.status_manual,
          'alasan', COALESCE(rv.alasan, ''),
          'disetujui_oleh', '',
          'tgl_persetujuan', rv.tgl_persetujuan,
          'diajukan_oleh', '',
          'diajukan_pada', rv.diajukan_pada
        ))
        FROM public.pm_schedule_revisions rv
        WHERE rv.status_manual = 'Disetujui'
          AND EXISTS (
            SELECT 1 FROM scoped_assets sa
            WHERE rv.asset_id = sa.id
               OR (rv.asset_id IS NULL AND lower(rv.lokasi) = lower(sa.lokasi) AND lower(rv.mesin) = lower(sa.asset_name))
          )
      ),
      '[]'::jsonb
    )
  INTO v_assets, v_plans, v_histories, v_revisions;

  RETURN jsonb_build_object(
    'found', true,
    'is_active', true,
    'server_wib_date', v_wib_today,
    'effective_year', v_eff_year,
    'monitor', to_jsonb(v_monitor),
    'assets', v_assets,
    'plans', v_plans,
    'histories', v_histories,
    'revisions', v_revisions
  );
END $function$;

REVOKE ALL ON FUNCTION public.rpc_get_public_pm_qr_schedule(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_get_public_pm_qr_schedule(text, integer) TO anon, authenticated;

COMMIT;
