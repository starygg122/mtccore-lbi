-- ============================================================================
-- MTCCore LBI — Relasi Tegas Gedung (`building_id`) & Integritas Cascading Ruangan
-- Cakupan:
--   1. Tambah kolom `building_id` (FK -> master_buildings.id ON DELETE SET NULL)
--      pada `public.master_assets` + index agar setiap mesin/equipment terikat
--      langsung ke Gedung induknya meskipun beberapa gedung memakai short-code
--      yang sama (mis. `UTL` / `LBI2`).
--   2. Backfill aman `master_assets.building_id` dari `master_rooms.parent_building_id`,
--      `master_areas.building_id`, dan pencocokan `gedung_area` / `building_code`.
--   3. Perbarui `rpc_save_asset_with_spec` agar menyimpan `building_id` dan
--      memvalidasi bahwa `room_id` (jika diisi) memang terdaftar pada Gedung yang dipilih.
-- Idempoten & non-destruktif.
-- ============================================================================

BEGIN;

ALTER TABLE public.master_assets
  ADD COLUMN IF NOT EXISTS building_id uuid REFERENCES public.master_buildings(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_master_assets_building_id
  ON public.master_assets (building_id);

CREATE INDEX IF NOT EXISTS idx_master_assets_building_room
  ON public.master_assets (building_id, room_id);

-- Backfill 1: Dari relasi ruangan (`master_rooms.parent_building_id`) — paling akurat
UPDATE public.master_assets ma
SET building_id = mr.parent_building_id
FROM public.master_rooms mr
WHERE ma.building_id IS NULL
  AND ma.room_id = mr.id
  AND mr.parent_building_id IS NOT NULL;

-- Backfill 2: Dari relasi area (`master_areas.building_id`)
UPDATE public.master_assets ma
SET building_id = ar.building_id
FROM public.master_areas ar
WHERE ma.building_id IS NULL
  AND ma.area_id = ar.id
  AND ar.building_id IS NOT NULL;

-- Backfill 3: Dari pencocokan `building_code` / `gedung_area` / `lokasi` terhadap `master_buildings`
UPDATE public.master_assets ma
SET building_id = (
  SELECT mb.id
  FROM public.master_buildings mb
  WHERE mb.is_active = true
  ORDER BY
    CASE
      WHEN lower(trim(mb.building_name)) = lower(trim(COALESCE(ma.gedung_area, ''))) THEN 0
      WHEN upper(trim(COALESCE(ma.building_code, ''))) = 'UTL'
        AND public.fn_derive_building_short_code(mb.building_name) = 'UTL'
        AND (
          (COALESCE(ma.lokasi, '') ILIKE '%LBI 1%' AND mb.building_name ILIKE '%LBI 1%')
          OR (COALESCE(ma.lokasi, '') NOT ILIKE '%LBI 1%' AND mb.building_name NOT ILIKE '%LBI 1%')
        ) THEN 1
      WHEN upper(trim(COALESCE(ma.building_code, ''))) <> ''
        AND public.fn_derive_building_short_code(mb.building_name) = upper(trim(ma.building_code))
        THEN 2
      WHEN COALESCE(ma.gedung_area, '') ILIKE '%Seaweed%' AND mb.building_name ILIKE '%Seaweed%' THEN 3
      WHEN COALESCE(ma.gedung_area, '') ILIKE '%Mandu%' AND mb.building_name ILIKE '%Mandu%' THEN 3
      WHEN COALESCE(ma.gedung_area, '') ILIKE 'LBI 1%' AND mb.building_name ILIKE 'LBI 1%' THEN 3
      ELSE 99
    END ASC,
    mb.sort_order ASC,
    mb.building_code ASC
  LIMIT 1
)
WHERE ma.building_id IS NULL;

-- Perbarui `rpc_save_asset_with_spec` dengan persistensi `building_id` & validasi lintas-gedung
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

  -- Validasi `building_id` jika disertakan
  IF v_building_id IS NOT NULL THEN
    SELECT mb.building_name INTO v_building_name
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

  -- Resolusi ruangan dari `room_id` bila dipilih + validasi lintas-gedung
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
      SELECT mb.building_name INTO v_building_name
      FROM public.master_buildings mb
      WHERE mb.id = v_building_id;
    END IF;

    IF v_room_name <> '' AND v_area_proses = '' THEN
      v_area_proses := v_room_name;
    END IF;
  END IF;

  IF v_bldg_code = '' THEN
    IF v_building_name <> '' THEN
      v_bldg_code := public.fn_derive_building_short_code(v_building_name, v_divisi);
    ELSE
      v_bldg_code := public.fn_derive_building_short_code(v_gedung, v_divisi);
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

COMMIT;
