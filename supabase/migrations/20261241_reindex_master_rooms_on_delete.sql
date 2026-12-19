-- ============================================================================
-- MTCCore LBI — Auto Re-Index Kode Ruangan / Area (`RM01`, `RM02`, ...)
-- Memastikan saat ruangan/area dihapus atau dipindahkan gedung:
--   1. Urutan kode `RM01, RM02, RM03, ...` per gedung otomatis merapat (kompak)
--      tanpa celah nomor kosong.
--   2. `master_assets.room_code` ikut tersinkron untuk seluruh mesin di ruangan
--      tersebut (atau direset ke `RM00` jika ruangannya dihapus), lalu
--      `fn_reindex_auto_assets()` menyelaraskan ID Equipment mode `auto`.
-- Idempoten & aman dijalankan berulang.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.fn_reindex_master_rooms(p_building_id uuid DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_bldg record;
  v_room record;
  v_seq integer;
  v_new_code text;
  v_changed_rooms integer := 0;
  v_assets_touched integer := 0;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat melakukan re-index ruangan.';
  END IF;

  CREATE TEMP TABLE IF NOT EXISTS _tmp_room_reindex (
    room_id uuid PRIMARY KEY,
    new_code text NOT NULL
  ) ON COMMIT DROP;

  TRUNCATE _tmp_room_reindex;

  FOR v_bldg IN
    SELECT DISTINCT parent_building_id
    FROM public.master_rooms
    WHERE parent_building_id IS NOT NULL
      AND (p_building_id IS NULL OR parent_building_id = p_building_id)
  LOOP
    PERFORM pg_advisory_xact_lock(hashtext('autonum:room:' || v_bldg.parent_building_id::text));

    v_seq := 0;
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
      FOR UPDATE
    LOOP
      v_seq := v_seq + 1;
      v_new_code := 'RM' || lpad(v_seq::text, GREATEST(2, length(v_seq::text)), '0');
      IF upper(trim(COALESCE(v_room.room_code, ''))) IS DISTINCT FROM v_new_code THEN
        INSERT INTO _tmp_room_reindex (room_id, new_code)
        VALUES (v_room.id, v_new_code);
      END IF;
    END LOOP;
  END LOOP;

  SELECT COUNT(*) INTO v_changed_rooms FROM _tmp_room_reindex;

  IF v_changed_rooms > 0 THEN
    -- Fase 1: kode sementara agar tidak menabrak unique index `(parent_building_id, room_code)`
    UPDATE public.master_rooms mr
    SET room_code = '__RM__/' || mr.id::text
    FROM _tmp_room_reindex t
    WHERE mr.id = t.room_id;

    -- Fase 2: tetapkan kode RMXX berurutan baru
    UPDATE public.master_rooms mr
    SET room_code = t.new_code, updated_at = now()
    FROM _tmp_room_reindex t
    WHERE mr.id = t.room_id;
  END IF;

  -- Sinkronkan `master_assets.room_code` untuk mesin yang terikat ke `room_id`
  UPDATE public.master_assets ma
  SET room_code = public.fn_normalize_room_code(mr.room_code), updated_at = now()
  FROM public.master_rooms mr
  WHERE ma.room_id = mr.id
    AND ma.room_code IS DISTINCT FROM public.fn_normalize_room_code(mr.room_code);

  GET DIAGNOSTICS v_assets_touched = ROW_COUNT;

  -- Reset `room_code` bila ruangan mesin sebelumnya telah dihapus (`room_id IS NULL`)
  UPDATE public.master_assets
  SET room_code = 'RM00', updated_at = now()
  WHERE room_id IS NULL
    AND room_code IS DISTINCT FROM 'RM00';

  IF FOUND THEN
    v_assets_touched := v_assets_touched + 1;
  END IF;

  IF v_assets_touched > 0 THEN
    PERFORM public.fn_reindex_auto_assets();
  END IF;

  RETURN v_changed_rooms;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_reindex_master_rooms(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.fn_reindex_master_rooms(uuid) FROM authenticated, anon;
GRANT EXECUTE ON FUNCTION public.fn_reindex_master_rooms(uuid) TO service_role;

-- Perbarui `rpc_delete_master_room`: hapus ruangan & langsung rapatkan urutan kode RM01..RMXX di gedung terkait
CREATE OR REPLACE FUNCTION public.rpc_delete_master_room(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_building_id uuid;
  v_had_assets boolean := false;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat menghapus Master Ruangan / Area.';
  END IF;

  SELECT parent_building_id INTO v_building_id
  FROM public.master_rooms
  WHERE id = p_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data ruangan / area tidak ditemukan.';
  END IF;

  IF v_building_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('autonum:room:' || v_building_id::text));
  END IF;

  PERFORM 1
  FROM public.master_rooms
  WHERE id = p_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data ruangan / area tidak ditemukan.';
  END IF;

  UPDATE public.master_assets
  SET room_id = NULL, room_code = 'RM00', updated_at = now()
  WHERE room_id = p_id;
  v_had_assets := FOUND;

  DELETE FROM public.master_rooms
  WHERE id = p_id;

  IF v_building_id IS NOT NULL THEN
    PERFORM public.fn_reindex_master_rooms(v_building_id);
  ELSIF v_had_assets THEN
    PERFORM public.fn_reindex_auto_assets();
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_delete_master_room(uuid) TO authenticated;

-- Perbarui `rpc_save_master_room`: rapatkan juga urutan gedung asal bila ruangan dipindah gedung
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
    SET room_code = v_code, updated_at = now()
    WHERE room_id = v_id
      AND room_code IS DISTINCT FROM v_code;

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

-- Rapikan celah kode RM yang mungkin sudah ada saat ini
SELECT public.fn_reindex_master_rooms(NULL);

COMMIT;
