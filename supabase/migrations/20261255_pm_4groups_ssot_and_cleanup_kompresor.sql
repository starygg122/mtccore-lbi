-- ============================================================================
-- MTCCore LBI — PM 4-Grup Dinamis (SSOT Master Mesin) & Hapus Total "Ruang Kompresor"
-- Cakupan:
--   1. Tambah helper deterministik `fn_derive_asset_pm_group` & `fn_derive_gedung_area_from_building`
--      yang menurunkan grup PM secara eksklusif ke 4 grup utama:
--        - Mesin LBI 1
--        - Mesin LBI 2
--        - Fac & Utl LBI 1
--        - Fac & Utl LBI 2
--      berdasarkan relasi `master_buildings` (`building_id` UUID -> LBI 1 / LBI 2)
--      dan `divisi` (`Mesin Produksi` vs `Facility` / `Utility`).
--   2. Bersihkan data lama jika ada kolom `lokasi` yang masih bernilai `Ruang Kompresor`
--      pada tabel PM (`pm_plans`, `pm_histories`, `pm_schedule_revisions`,
--      `pm_checklist_statuses`, `pm_checklist_logs`, `pm_qr_monitors`, `master_assets`)
--      tanpa menghapus jadwal atau riwayat PM.
--   3. Perbaiki `building_id` legacy yang sempat ter-backfill ke gedung LBI 1 padahal
--      asetnya berada di LBI 2 (mis. `LVMDP (Panel) LBI 2`), lalu sinkronkan `lokasi`
--      seluruh `master_assets` agar 100% selaras dengan `building_id + divisi`.
--   4. Perbarui `rpc_save_asset_with_spec`, `rpc_save_master_building`, dan
--      `rpc_save_master_room` agar perubahan Gedung atau Divisi di Master Mesin /
--      Master Gedung / Master Ruangan otomatis memperbarui `facility`, `gedung_area`,
--      dan `lokasi` (dan otomatis cascade ke seluruh tabel PM lewat
--      `trg_cascade_master_asset_rename`).
-- Idempoten & non-destruktif.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Helper Deterministik SSOT Grup PM (4 Grup Utama Saja)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_derive_building_facility(
  p_facility_group text,
  p_building_name text,
  p_kode_singkat text DEFAULT ''
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_fg text := upper(trim(COALESCE(p_facility_group, '')));
  v_name text := lower(trim(COALESCE(p_building_name, '')));
  v_short text := upper(regexp_replace(trim(COALESCE(p_kode_singkat, '')), '[^A-Za-z0-9]+', '', 'g'));
BEGIN
  IF v_fg = 'LBI 2'
     OR v_name ~ 'lbi\s*2'
     OR v_name LIKE '%mandu%'
     OR v_name LIKE '%seaweed%'
     OR v_short LIKE 'LBI2%'
  THEN
    RETURN 'LBI 2';
  END IF;

  RETURN 'LBI 1';
END;
$$;

REVOKE ALL ON FUNCTION public.fn_derive_building_facility(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_derive_building_facility(text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_derive_gedung_area_from_building(
  p_facility_group text,
  p_building_name text,
  p_kode_singkat text DEFAULT '',
  p_fallback text DEFAULT 'LBI 1'
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_name text := lower(trim(COALESCE(p_building_name, '')));
  v_fac text;
BEGIN
  IF v_name LIKE '%seaweed%' THEN
    RETURN 'LBI 2 - Seaweed';
  END IF;

  v_fac := public.fn_derive_building_facility(p_facility_group, p_building_name, p_kode_singkat);
  IF v_fac = 'LBI 2' THEN
    RETURN 'LBI 2 - Mandu';
  END IF;

  IF trim(COALESCE(p_building_name, '')) <> '' OR trim(COALESCE(p_facility_group, '')) <> '' THEN
    RETURN 'LBI 1';
  END IF;

  RETURN COALESCE(NULLIF(trim(COALESCE(p_fallback, '')), ''), 'LBI 1');
END;
$$;

REVOKE ALL ON FUNCTION public.fn_derive_gedung_area_from_building(text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_derive_gedung_area_from_building(text, text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_derive_asset_pm_group(
  p_building_id uuid,
  p_divisi text,
  p_fallback_gedung text DEFAULT '',
  p_fallback_lokasi text DEFAULT ''
)
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  v_fg text;
  v_bname text;
  v_bshort text;
  v_facility text := NULL;
  v_div text := lower(trim(COALESCE(p_divisi, '')));
  v_fb_gdg text := lower(trim(COALESCE(p_fallback_gedung, '')));
  v_fb_lok text := lower(trim(COALESCE(p_fallback_lokasi, '')));
  v_is_fac boolean := false;
BEGIN
  IF p_building_id IS NOT NULL THEN
    SELECT mb.facility_group, mb.building_name, mb.kode_singkat
    INTO v_fg, v_bname, v_bshort
    FROM public.master_buildings mb
    WHERE mb.id = p_building_id;

    IF FOUND THEN
      v_facility := public.fn_derive_building_facility(v_fg, v_bname, v_bshort);
    END IF;
  END IF;

  IF v_facility IS NULL THEN
    IF v_fb_gdg ~ 'lbi\s*2' OR v_fb_gdg LIKE '%mandu%' OR v_fb_gdg LIKE '%seaweed%' OR v_fb_lok ~ 'lbi\s*2' THEN
      v_facility := 'LBI 2';
    ELSE
      v_facility := 'LBI 1';
    END IF;
  END IF;

  v_is_fac := (
    v_div IN ('facility', 'utility')
    OR (v_div = '' AND (v_fb_lok LIKE '%fac%' OR v_fb_lok LIKE '%utl%' OR v_fb_lok LIKE '%util%'))
  );

  IF v_is_fac THEN
    RETURN CASE WHEN v_facility = 'LBI 2' THEN 'Fac & Utl LBI 2' ELSE 'Fac & Utl LBI 1' END;
  END IF;

  RETURN CASE WHEN v_facility = 'LBI 2' THEN 'Mesin LBI 2' ELSE 'Mesin LBI 1' END;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_derive_asset_pm_group(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_derive_asset_pm_group(uuid, text, text, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 2. Perbaiki Aset Legacy dengan `building_id` LBI 1 padahal Aset LBI 2 & Sinkronisasi 4 Grup
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_lbi2_mandu_id uuid;
  v_lbi2_mandu_short text;
BEGIN
  SELECT id, COALESCE(NULLIF(upper(trim(kode_singkat)), ''), 'LBI2')
  INTO v_lbi2_mandu_id, v_lbi2_mandu_short
  FROM public.master_buildings
  WHERE is_active = true
    AND (building_name ILIKE '%mandu%' OR building_code = 'GDG-02')
  ORDER BY sort_order ASC, building_code ASC
  LIMIT 1;

  IF v_lbi2_mandu_id IS NOT NULL THEN
    -- Khusus aset legacy yang facility='LBI 2' dan gedung_area='LBI 2 - Mandu' serta asset_code berakhiran '/LBI2'
    -- namun ter-backfill ke gedung LBI 1 tanpa room_id.
    UPDATE public.master_assets a
    SET
      building_id = v_lbi2_mandu_id,
      building_code = v_lbi2_mandu_short,
      updated_at = now()
    FROM public.master_buildings mb
    WHERE a.building_id = mb.id
      AND a.room_id IS NULL
      AND a.facility = 'LBI 2'
      AND a.gedung_area = 'LBI 2 - Mandu'
      AND upper(trim(a.asset_code)) LIKE '%/LBI2'
      AND public.fn_derive_building_facility(mb.facility_group, mb.building_name, mb.kode_singkat) = 'LBI 1';
  END IF;
END;
$$;

-- Sinkronkan `facility`, `gedung_area`, dan `lokasi` seluruh `master_assets` yang punya `building_id`
-- agar 100% mengikuti 4 grup utama dinamis (trigger `trg_cascade_master_asset_rename` otomatis
-- meng-cascade perubahan `lokasi` ke pm_plans, pm_histories, pm_schedule_revisions, dll.).
UPDATE public.master_assets a
SET
  facility = public.fn_derive_building_facility(mb.facility_group, mb.building_name, mb.kode_singkat),
  gedung_area = public.fn_derive_gedung_area_from_building(mb.facility_group, mb.building_name, mb.kode_singkat, a.gedung_area),
  lokasi = public.fn_derive_asset_pm_group(a.building_id, a.divisi, a.gedung_area, a.lokasi),
  updated_at = now()
FROM public.master_buildings mb
WHERE a.building_id = mb.id
  AND (
    a.lokasi IS DISTINCT FROM public.fn_derive_asset_pm_group(a.building_id, a.divisi, a.gedung_area, a.lokasi)
    OR a.facility IS DISTINCT FROM public.fn_derive_building_facility(mb.facility_group, mb.building_name, mb.kode_singkat)
    OR a.lokasi ILIKE '%kompresor%'
  );

-- Bersihkan aset legacy tanpa building_id jika masih ada `lokasi = Ruang Kompresor`
UPDATE public.master_assets a
SET
  lokasi = public.fn_derive_asset_pm_group(NULL, a.divisi, a.gedung_area, a.lokasi),
  updated_at = now()
WHERE a.building_id IS NULL
  AND a.lokasi ILIKE '%kompresor%';

-- ----------------------------------------------------------------------------
-- 3. Bersihkan Sisa Nilai "Ruang Kompresor" di Seluruh Tabel PM (Data Tetap Utuh)
-- ----------------------------------------------------------------------------
UPDATE public.pm_plans p
SET
  lokasi = COALESCE(
    (SELECT a.lokasi FROM public.master_assets a WHERE a.id = p.asset_id),
    'Fac & Utl LBI 1'
  ),
  updated_at = now()
WHERE p.lokasi ILIKE '%kompresor%';

UPDATE public.pm_histories h
SET
  lokasi = COALESCE(
    (SELECT a.lokasi FROM public.master_assets a WHERE a.id = h.asset_id),
    'Fac & Utl LBI 1'
  ),
  updated_at = now()
WHERE h.lokasi ILIKE '%kompresor%';

UPDATE public.pm_schedule_revisions r
SET
  lokasi = COALESCE(
    (SELECT a.lokasi FROM public.master_assets a WHERE a.id = r.asset_id),
    'Fac & Utl LBI 1'
  ),
  updated_at = now()
WHERE r.lokasi ILIKE '%kompresor%';

UPDATE public.pm_checklist_statuses s
SET
  lokasi = COALESCE(
    (SELECT a.lokasi FROM public.master_assets a WHERE a.id = s.asset_id),
    'Fac & Utl LBI 1'
  ),
  updated_at = now()
WHERE s.lokasi ILIKE '%kompresor%';

UPDATE public.pm_checklist_logs l
SET
  lokasi = COALESCE(
    (SELECT a.lokasi FROM public.master_assets a WHERE a.id = l.asset_id),
    'Fac & Utl LBI 1'
  )
WHERE l.lokasi ILIKE '%kompresor%';

UPDATE public.pm_qr_monitors q
SET
  lokasi = 'Semua Lokasi (pengunjung pilih)',
  updated_at = now()
WHERE q.lokasi ILIKE '%kompresor%';

-- ----------------------------------------------------------------------------
-- 4. Perbarui `rpc_save_master_building`: Sinkronkan Grup PM Aset saat Gedung Diubah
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
  v_facility text;
  v_gedung_area text;
  v_seq integer;
  v_code text;
  v_row public.master_buildings;
  v_code_changed boolean := false;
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
    WHEN v_name ILIKE '%lbi 2%' OR v_name ILIKE '%lbi2%' OR v_name ILIKE '%mandu%' OR v_name ILIKE '%seaweed%' THEN 'LBI 2'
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

    v_facility := public.fn_derive_building_facility(v_group, v_name, v_kode_singkat);
    v_gedung_area := public.fn_derive_gedung_area_from_building(v_group, v_name, v_kode_singkat, 'LBI 1');

    -- Cek apakah kode_singkat berubah sebelum update untuk re-index mode auto
    SELECT EXISTS (
      SELECT 1 FROM public.master_assets
      WHERE building_id = v_id AND building_code IS DISTINCT FROM v_kode_singkat
    ) INTO v_code_changed;

    -- Sinkronkan building_code, facility, gedung_area, dan lokasi (grup PM 4-kategori)
    UPDATE public.master_assets
    SET
      building_code = v_kode_singkat,
      facility = v_facility,
      gedung_area = v_gedung_area,
      lokasi = public.fn_derive_asset_pm_group(v_id, divisi, v_gedung_area, lokasi),
      updated_at = now()
    WHERE building_id = v_id
      AND (
        building_code IS DISTINCT FROM v_kode_singkat
        OR facility IS DISTINCT FROM v_facility
        OR gedung_area IS DISTINCT FROM v_gedung_area
        OR lokasi IS DISTINCT FROM public.fn_derive_asset_pm_group(v_id, divisi, v_gedung_area, lokasi)
      );

    IF v_code_changed AND EXISTS (
      SELECT 1 FROM public.master_assets
      WHERE building_id = v_id AND numbering_mode = 'auto'
    ) THEN
      PERFORM public.fn_reindex_auto_assets();
    END IF;
  END IF;

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_save_master_building(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_save_master_building(jsonb) TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. Perbarui `rpc_save_master_room`: Sinkronkan Grup PM Aset saat Ruangan Pindah Gedung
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
  v_building_group text;
  v_building_code text;
  v_facility text;
  v_gedung_area text;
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

  SELECT building_name, kode_singkat, facility_group
  INTO v_building_name, v_building_short, v_building_group
  FROM public.master_buildings
  WHERE id = v_building_id;

  IF v_building_id IS NULL OR v_building_name IS NULL THEN
    RAISE EXCEPTION 'Gedung induk wajib dipilih terlebih dahulu.';
  END IF;

  v_building_code := COALESCE(
    NULLIF(upper(regexp_replace(trim(COALESCE(v_building_short, '')), '[^A-Za-z0-9]+', '', 'g')), ''),
    public.fn_derive_building_short_code(v_building_name)
  );
  v_facility := public.fn_derive_building_facility(v_building_group, v_building_name, v_building_code);
  v_gedung_area := public.fn_derive_gedung_area_from_building(v_building_group, v_building_name, v_building_code, 'LBI 1');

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
      facility = v_facility,
      gedung_area = v_gedung_area,
      lokasi = public.fn_derive_asset_pm_group(v_building_id, divisi, v_gedung_area, lokasi),
      updated_at = now()
    WHERE room_id = v_id
      AND (
        room_code IS DISTINCT FROM v_code
        OR building_id IS DISTINCT FROM v_building_id
        OR building_code IS DISTINCT FROM v_building_code
        OR facility IS DISTINCT FROM v_facility
        OR gedung_area IS DISTINCT FROM v_gedung_area
        OR lokasi IS DISTINCT FROM public.fn_derive_asset_pm_group(v_building_id, divisi, v_gedung_area, lokasi)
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

REVOKE ALL ON FUNCTION public.rpc_save_master_room(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_save_master_room(jsonb) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. Perbarui `rpc_save_asset_with_spec`: Turunkan `facility`, `gedung_area`, `lokasi`
--    secara otoritatif dari `building_id` (Master Gedung) + `divisi`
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
  v_building_group text := '';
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
    SELECT mb.building_name, mb.kode_singkat, mb.facility_group
    INTO v_building_name, v_building_short, v_building_group
    FROM public.master_buildings mb
    WHERE mb.id = v_building_id;

    IF v_building_name IS NULL OR v_building_name = '' THEN
      RAISE EXCEPTION 'Gedung yang dipilih tidak ditemukan pada Master Gedung.';
    END IF;
  END IF;

  v_divisi := COALESCE(NULLIF(trim(COALESCE(p_asset ->> 'divisi', '')), ''), 'Mesin Produksi');
  v_department := CASE WHEN v_divisi IN ('Facility', 'Utility') THEN 'Facility' ELSE 'Machine' END;
  v_gedung := COALESCE(NULLIF(trim(COALESCE(p_asset ->> 'gedung_area', '')), ''), 'LBI 1');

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
      SELECT mb.building_name, mb.kode_singkat, mb.facility_group
      INTO v_building_name, v_building_short, v_building_group
      FROM public.master_buildings mb
      WHERE mb.id = v_building_id;
    END IF;

    IF v_room_name <> '' AND v_area_proses = '' THEN
      v_area_proses := v_room_name;
    END IF;
  END IF;

  -- Jika sedang edit dan payload tidak mengirim `building_id`, warisi `building_id` existing
  IF v_asset_id IS NOT NULL AND v_building_id IS NULL THEN
    SELECT a.building_id INTO v_building_id
    FROM public.master_assets a
    WHERE a.id = v_asset_id;

    IF v_building_id IS NOT NULL THEN
      SELECT mb.building_name, mb.kode_singkat, mb.facility_group
      INTO v_building_name, v_building_short, v_building_group
      FROM public.master_buildings mb
      WHERE mb.id = v_building_id;
    END IF;
  END IF;

  -- Turunkan `building_code`, `facility`, `gedung_area`, dan `lokasi` (4 grup PM utama)
  -- secara 100% deterministik dari Master Gedung (`building_id`) + `divisi`
  IF v_building_id IS NOT NULL THEN
    v_bldg_code := COALESCE(
      NULLIF(upper(regexp_replace(trim(COALESCE(v_building_short, '')), '[^A-Za-z0-9]+', '', 'g')), ''),
      public.fn_derive_building_short_code(v_building_name, v_divisi)
    );
    v_facility := public.fn_derive_building_facility(v_building_group, v_building_name, v_bldg_code);
    v_gedung := public.fn_derive_gedung_area_from_building(v_building_group, v_building_name, v_bldg_code, v_gedung);
    v_lokasi := public.fn_derive_asset_pm_group(v_building_id, v_divisi, v_gedung, COALESCE(p_asset ->> 'lokasi', ''));
  ELSE
    IF v_bldg_code = '' THEN
      v_bldg_code := public.fn_derive_building_short_code(v_gedung, v_divisi);
    END IF;
    v_facility := CASE WHEN v_gedung ILIKE 'LBI 2%' THEN 'LBI 2' ELSE 'LBI 1' END;
    v_lokasi := public.fn_derive_asset_pm_group(NULL, v_divisi, v_gedung, COALESCE(p_asset ->> 'lokasi', ''));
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

REVOKE ALL ON FUNCTION public.rpc_save_asset_with_spec(jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_save_asset_with_spec(jsonb, jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
