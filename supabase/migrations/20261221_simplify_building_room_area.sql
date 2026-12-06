-- ============================================================================
-- MTCCore LBI — Penyederhanaan Lokasi 2 Tingkat: Master Gedung -> Ruangan / Area
-- - Menghilangkan kebutuhan input manual `Kelompok Fasilitas` pada Master Gedung
--   (diturunkan otomatis di backend untuk kompatibilitas).
-- - Menambahkan kolom `location_type` ('Ruangan' | 'Area') pada `master_rooms`
--   sehingga satu menu `Ruangan / Area` mencakup ruang tertutup (HR Room, Office,
--   Meeting Room) maupun area terbuka/proses (Area Cooking, Preparasi Sayur/Ayam).
-- Idempoten & aman dijalankan berulang.
-- ============================================================================

BEGIN;

ALTER TABLE public.master_rooms
  ADD COLUMN IF NOT EXISTS location_type text NOT NULL DEFAULT 'Ruangan';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.master_rooms'::regclass
      AND conname = 'master_rooms_location_type_check'
  ) THEN
    ALTER TABLE public.master_rooms
      ADD CONSTRAINT master_rooms_location_type_check
      CHECK (location_type IN ('Ruangan', 'Area'));
  END IF;
END $$;

-- Perbarui `rpc_save_master_building`: `facility_group` diturunkan otomatis dari `building_name`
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
  END IF;

  RETURN to_jsonb(v_row);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_save_master_building(jsonb) TO authenticated;

-- Perbarui `rpc_save_master_room`: dukung `location_type` ('Ruangan' | 'Area')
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

  IF v_building_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.master_buildings WHERE id = v_building_id) THEN
    RAISE EXCEPTION 'Gedung induk wajib dipilih terlebih dahulu.';
  END IF;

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
      room_code, room_name, location_type, parent_building_id, area_id, is_active, updated_at
    ) VALUES (
      v_code,
      v_room_name,
      v_loc_type,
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
      RAISE EXCEPTION 'Data ruangan / area tidak ditemukan.';
    END IF;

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
      location_type = v_loc_type,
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

COMMIT;
