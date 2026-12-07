-- ============================================================================
-- MTCCore LBI — Revisi Format & Mode Penomoran ID Equipment / Mesin
-- Format Standar: EQP/XXX/YYYYMM/SingkatanMesin-XX/ME/GEDUNG
--   - EQP              : Prefix tetap
--   - XXX              : Nomor urut mesin 3 digit (001, 002, ...), otomatis
--                        re-index saat hapus bila numbering_mode = 'auto'
--   - YYYYMM           : Tahun & bulan pengadaan (fallback '000000')
--   - SingkatanMesin-XX: Auto-singkatan nama mesin + '-XX' 2 digit jika ada angka
--   - ME               : Kode departemen tetap
--   - GEDUNG           : Kode gedung pilihan user (LBI1, LBI2, UTL, dll.)
-- Mode Penomoran per Mesin:
--   - numbering_mode: 'manual' (default) | 'auto'
--   - Seluruh relasi transaksi tetap terhubung via primary key internal `id` UUID
-- Idempoten & aman dijalankan berulang.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Tambah kolom baru pada `public.master_assets`
-- ----------------------------------------------------------------------------
ALTER TABLE public.master_assets
  ADD COLUMN IF NOT EXISTS numbering_mode text NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS procurement_period text NOT NULL DEFAULT '000000',
  ADD COLUMN IF NOT EXISTS machine_abbr text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS building_code text NOT NULL DEFAULT 'LBI1';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.master_assets'::regclass
      AND conname = 'master_assets_numbering_mode_check'
  ) THEN
    ALTER TABLE public.master_assets
      ADD CONSTRAINT master_assets_numbering_mode_check
      CHECK (numbering_mode IN ('manual', 'auto'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.master_assets'::regclass
      AND conname = 'master_assets_procurement_period_check'
  ) THEN
    ALTER TABLE public.master_assets
      ADD CONSTRAINT master_assets_procurement_period_check
      CHECK (procurement_period ~ '^\d{6}$');
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_master_assets_numbering_mode
  ON public.master_assets (numbering_mode, created_at, id);

CREATE INDEX IF NOT EXISTS idx_master_assets_building_code
  ON public.master_assets (building_code);

-- ----------------------------------------------------------------------------
-- 2. Fungsi Helper: Auto-Singkatan Mesin, Kode Gedung, & Builder ID Equipment
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_generate_machine_abbr(p_name text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_clean text;
  v_tokens text[];
  v_words text[] := ARRAY[]::text[];
  v_last_num text := NULL;
  v_tok text;
  v_abbr text := '';
  v_num_str text;
BEGIN
  -- Hapus simbol non-alfanumerik (seperti /, &, -, (, ), .) menjadi spasi
  v_clean := regexp_replace(COALESCE(p_name, ''), '[^A-Za-z0-9]+', ' ', 'g');
  -- Pisahkan huruf dan angka yang menempel (mis. Boiler1 -> Boiler 1, ABF02 -> ABF 02)
  v_clean := regexp_replace(v_clean, '([A-Za-z])([0-9])', '\1 \2', 'g');
  v_clean := regexp_replace(v_clean, '([0-9])([A-Za-z])', '\1 \2', 'g');
  v_clean := trim(regexp_replace(v_clean, '\s+', ' ', 'g'));

  IF v_clean = '' THEN
    RETURN 'EQ';
  END IF;

  v_tokens := string_to_array(v_clean, ' ');

  FOREACH v_tok IN ARRAY v_tokens LOOP
    IF v_tok ~ '^[0-9]+$' THEN
      v_last_num := COALESCE(NULLIF(regexp_replace(v_tok, '^0+', ''), ''), '0');
    ELSIF v_tok ~ '^[A-Za-z]+$' THEN
      v_words := array_append(v_words, upper(v_tok));
    END IF;
  END LOOP;

  IF COALESCE(array_length(v_words, 1), 0) = 0 THEN
    v_abbr := 'EQ';
  ELSIF array_length(v_words, 1) = 1 THEN
    -- 1 kata: ambil 2 huruf pertama kapital (Boiler -> BO, Chiller -> CH)
    v_abbr := left(v_words[1], 2);
  ELSE
    -- 2 atau lebih kata: ambil huruf depan masing-masing kata kapital
    -- (Kompresor angin -> KA, Air blast chiller -> ABC, Planetary Mixer -> PM)
    FOR i IN 1..array_length(v_words, 1) LOOP
      v_abbr := v_abbr || left(v_words[i], 1);
    END LOOP;
  END IF;

  IF v_last_num IS NOT NULL THEN
    v_num_str := lpad(v_last_num, GREATEST(2, length(v_last_num)), '0');
    RETURN v_abbr || '-' || v_num_str;
  END IF;

  RETURN v_abbr;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_derive_building_short_code(
  p_gedung text,
  p_divisi text DEFAULT ''
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_raw text := trim(COALESCE(p_gedung, ''));
  v_upper text := upper(v_raw);
  v_alnum text;
BEGIN
  IF v_raw = '' THEN
    IF upper(trim(COALESCE(p_divisi, ''))) = 'UTILITY' THEN
      RETURN 'UTL';
    END IF;
    RETURN 'LBI1';
  END IF;

  -- Jika sudah berbentuk kode singkat (mis. LBI1, LBI2, LBI2S, UTL, OUT)
  IF v_upper ~ '^[A-Z0-9]{2,10}$' AND v_upper NOT LIKE 'GDG%' THEN
    RETURN v_upper;
  END IF;

  IF v_upper LIKE '%SEAWEED%' THEN
    RETURN 'LBI2S';
  ELSIF v_upper LIKE '%MANDU%' OR v_upper LIKE 'LBI 2%' OR v_upper LIKE 'LBI2%' THEN
    RETURN 'LBI2';
  ELSIF v_upper LIKE '%NON-GEDUNG%' OR v_upper LIKE '%OUTDOOR%' OR v_upper LIKE '%LUAR%' THEN
    RETURN 'OUT';
  ELSIF v_upper LIKE '%UTIL%' THEN
    RETURN 'UTL';
  ELSIF v_upper LIKE 'LBI 1%' OR v_upper LIKE 'LBI1%' THEN
    RETURN 'LBI1';
  END IF;

  v_alnum := upper(regexp_replace(v_raw, '[^A-Za-z0-9]+', '', 'g'));
  IF v_alnum = '' THEN
    RETURN 'LBI1';
  END IF;
  RETURN left(v_alnum, 8);
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_build_equipment_id(
  p_seq integer,
  p_period text,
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
  v_abbr text;
  v_bldg text;
BEGIN
  v_seq_str := lpad(v_seq::text, GREATEST(3, length(v_seq::text)), '0');
  v_period := CASE
    WHEN COALESCE(trim(p_period), '') ~ '^\d{6}$' THEN trim(p_period)
    ELSE '000000'
  END;
  v_abbr := upper(regexp_replace(trim(COALESCE(p_abbr, '')), '[^A-Za-z0-9-]+', '', 'g'));
  v_abbr := trim(BOTH '-' FROM v_abbr);
  IF v_abbr = '' THEN
    v_abbr := 'EQ';
  END IF;
  v_bldg := upper(regexp_replace(trim(COALESCE(p_building_code, '')), '[^A-Za-z0-9]+', '', 'g'));
  IF v_bldg = '' THEN
    v_bldg := 'LBI1';
  END IF;

  RETURN 'EQP/' || v_seq_str || '/' || v_period || '/' || v_abbr || '/ME/' || v_bldg;
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. Backfill metadata untuk data existing (tetap mode 'manual' & tidak ubah asset_code)
-- ----------------------------------------------------------------------------
UPDATE public.master_assets
SET
  numbering_mode = COALESCE(NULLIF(numbering_mode, ''), 'manual'),
  procurement_period = CASE
    WHEN procurement_period ~ '^\d{6}$' THEN procurement_period
    ELSE '000000'
  END,
  machine_abbr = CASE
    WHEN trim(COALESCE(machine_abbr, '')) <> '' THEN upper(trim(machine_abbr))
    ELSE public.fn_generate_machine_abbr(asset_name)
  END,
  building_code = CASE
    WHEN trim(COALESCE(building_code, '')) <> '' AND upper(trim(building_code)) <> 'LBI1' THEN upper(trim(building_code))
    ELSE public.fn_derive_building_short_code(gedung_area, divisi)
  END;

-- ----------------------------------------------------------------------------
-- 4. Engine Re-Index Otomatis Khusus Mesin Mode 'auto' (Anti-Tabrak & 2-Phase Safe)
--    - Tidak pernah menyentuh atau menimpa mesin ber-mode 'manual'
--    - Mengisi nomor urut 001, 002, 003, ... berurutan melewati nomor yang dipakai manual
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
  v_bldg text;
  v_new_code text;
  v_changed_count integer := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('autonum:asset:eqp'));

  -- Kumpulkan nomor urut XXX yang sedang dipakai mesin ber-mode 'manual'
  SELECT COALESCE(
    ARRAY(
      SELECT DISTINCT (regexp_match(upper(trim(asset_code)), '^EQP/(\d+)/'))[1]::integer
      FROM public.master_assets
      WHERE numbering_mode = 'manual'
        AND upper(trim(asset_code)) ~ '^EQP/\d+/'
    ),
    ARRAY[]::integer[]
  ) INTO v_used_seqs;

  -- Tabel sementara di transaksi untuk rencana pembaruan 2-phase
  CREATE TEMP TABLE IF NOT EXISTS _tmp_auto_reindex (
    asset_id uuid PRIMARY KEY,
    new_code text NOT NULL,
    new_abbr text NOT NULL,
    new_period text NOT NULL,
    new_bldg text NOT NULL
  ) ON COMMIT DROP;

  TRUNCATE _tmp_auto_reindex;

  FOR v_rec IN
    SELECT id, asset_code, asset_name, procurement_period, machine_abbr, building_code, gedung_area, divisi
    FROM public.master_assets
    WHERE numbering_mode = 'auto'
    ORDER BY created_at ASC, id ASC
    FOR UPDATE
  LOOP
    v_seq := public.fn_find_smallest_missing_seq(v_used_seqs);
    v_used_seqs := array_append(v_used_seqs, v_seq);

    v_abbr := public.fn_generate_machine_abbr(v_rec.asset_name);
    v_period := CASE
      WHEN COALESCE(v_rec.procurement_period, '') ~ '^\d{6}$' THEN v_rec.procurement_period
      ELSE '000000'
    END;
    v_bldg := COALESCE(
      NULLIF(upper(regexp_replace(trim(COALESCE(v_rec.building_code, '')), '[^A-Za-z0-9]+', '', 'g')), ''),
      public.fn_derive_building_short_code(v_rec.gedung_area, v_rec.divisi)
    );
    v_new_code := public.fn_build_equipment_id(v_seq, v_period, v_abbr, v_bldg);

    IF upper(trim(v_rec.asset_code)) IS DISTINCT FROM upper(trim(v_new_code))
       OR COALESCE(v_rec.machine_abbr, '') IS DISTINCT FROM v_abbr
       OR COALESCE(v_rec.building_code, '') IS DISTINCT FROM v_bldg
       OR COALESCE(v_rec.procurement_period, '') IS DISTINCT FROM v_period
    THEN
      INSERT INTO _tmp_auto_reindex (asset_id, new_code, new_abbr, new_period, new_bldg)
      VALUES (v_rec.id, v_new_code, v_abbr, v_period, v_bldg);
    END IF;
  END LOOP;

  SELECT COUNT(*) INTO v_changed_count FROM _tmp_auto_reindex;

  IF v_changed_count > 0 THEN
    -- Phase 1: kode sementara agar tidak melanggar unique index saat swap/shift nomor urut
    UPDATE public.master_assets ma
    SET asset_code = '__REIDX__/' || ma.id::text
    FROM _tmp_auto_reindex t
    WHERE ma.id = t.asset_id;

    -- Phase 2: terapkan kode final
    UPDATE public.master_assets ma
    SET
      asset_code = t.new_code,
      machine_abbr = t.new_abbr,
      equipment_prefix = t.new_abbr,
      procurement_period = t.new_period,
      building_code = t.new_bldg,
      updated_at = now()
    FROM _tmp_auto_reindex t
    WHERE ma.id = t.asset_id;

    -- Sinkronkan `asset_specs.id_mesin` (relasi tetap via `asset_id` UUID)
    UPDATE public.asset_specs sp
    SET id_mesin = t.new_code, updated_at = now()
    FROM _tmp_auto_reindex t
    WHERE sp.asset_id = t.asset_id;
  END IF;

  RETURN v_changed_count;
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. Perbarui `rpc_preview_master_autonumber` untuk mendukung `next_eqp_seq`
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
        SELECT (regexp_match(upper(trim(room_code)), '^RM-(\d+)$'))[1]::integer
        FROM public.master_rooms
        WHERE parent_building_id = v_building_id
          AND upper(trim(room_code)) ~ '^RM-\d+$'
      )
    ) INTO v_seq;
    RETURN jsonb_build_object('room_code', public.fn_format_autonum('RM', v_seq, 3));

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
-- 6. Perbarui `rpc_save_asset_with_spec` untuk Format EQP & Mode Manual/Auto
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
  v_room_id uuid := NULLIF(trim(COALESCE(p_asset ->> 'room_id', '')), '')::uuid;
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

  IF v_mode = 'auto' THEN
    v_abbr := public.fn_generate_machine_abbr(v_asset_name);
  ELSE
    v_abbr := upper(regexp_replace(v_abbr, '[^A-Za-z0-9-]+', '', 'g'));
    v_abbr := trim(BOTH '-' FROM v_abbr);
    IF v_abbr = '' THEN
      v_abbr := public.fn_generate_machine_abbr(v_asset_name);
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
      v_asset_code := public.fn_build_equipment_id(v_seq_eqp, v_period, v_abbr, v_bldg_code);
    ELSE
      IF v_asset_code = '' THEN
        SELECT public.fn_find_smallest_missing_seq(
          ARRAY(
            SELECT DISTINCT (regexp_match(upper(trim(asset_code)), '^EQP/(\d+)/'))[1]::integer
            FROM public.master_assets
            WHERE upper(trim(asset_code)) ~ '^EQP/\d+/'
          )
        ) INTO v_seq_eqp;
        v_asset_code := public.fn_build_equipment_id(v_seq_eqp, v_period, v_abbr, v_bldg_code);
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
      v_abbr,
      v_asset_code,
      v_asset_name,
      v_mode,
      v_period,
      v_abbr,
      v_bldg_code,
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

    v_mode_changed_from_auto := (v_existing.numbering_mode = 'auto' AND v_mode = 'manual');

    IF v_mode = 'auto' THEN
      -- Pertahankan asset_code sementara lalu biarkan fn_reindex_auto_assets merapikan finalnya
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

  -- Jika mode 'auto' (atau baru keluar dari 'auto'), jalankan re-index atomik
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
-- 7. RPC Toggle Mode Manual <-> Auto per Mesin (Quick Switch di Tabel)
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
    UPDATE public.master_assets
    SET
      numbering_mode = 'auto',
      procurement_period = CASE
        WHEN procurement_period ~ '^\d{6}$' THEN procurement_period
        ELSE '000000'
      END,
      machine_abbr = public.fn_generate_machine_abbr(asset_name),
      building_code = COALESCE(
        NULLIF(upper(regexp_replace(trim(COALESCE(building_code, '')), '[^A-Za-z0-9]+', '', 'g')), ''),
        public.fn_derive_building_short_code(gedung_area, divisi)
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

  -- Re-index seluruh mesin mode 'auto' agar nomor urut XXX selalu rapi & bebas tabrakan
  PERFORM public.fn_reindex_auto_assets();

  SELECT * INTO v_row
  FROM public.master_assets
  WHERE id = p_asset_id;

  RETURN to_jsonb(v_row);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_toggle_asset_numbering_mode(uuid, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 8. RPC Hapus Mesin + Auto Re-Index Mesin Mode 'auto'
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_delete_asset(p_asset_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleted_code text;
  v_reindexed integer := 0;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat menghapus data Master Mesin.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('autonum:asset:eqp'));

  DELETE FROM public.master_assets
  WHERE id = p_asset_id
  RETURNING asset_code INTO v_deleted_code;

  IF v_deleted_code IS NULL THEN
    RAISE EXCEPTION 'Data mesin tidak ditemukan.';
  END IF;

  v_reindexed := public.fn_reindex_auto_assets();

  RETURN jsonb_build_object(
    'deleted', true,
    'deleted_code', v_deleted_code,
    'reindexed_count', v_reindexed
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_delete_asset(uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 9. RPC Migrasi / Konversi Format Data Lama ke EQP/... (Tetap Mode 'manual')
-- ----------------------------------------------------------------------------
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
  v_bldg text;
  v_new_code text;
  v_migrated integer := 0;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat mengonversi format ID Equipment.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('autonum:asset:eqp'));

  -- Kumpulkan nomor urut XXX yang sudah dipakai oleh data berformat EQP/...
  SELECT COALESCE(
    ARRAY(
      SELECT DISTINCT (regexp_match(upper(trim(asset_code)), '^EQP/(\d+)/'))[1]::integer
      FROM public.master_assets
      WHERE upper(trim(asset_code)) ~ '^EQP/\d+/'
    ),
    ARRAY[]::integer[]
  ) INTO v_used_seqs;

  FOR v_rec IN
    SELECT id, asset_code, legacy_machine_id, asset_name, procurement_period, building_code, gedung_area, divisi
    FROM public.master_assets
    WHERE (NOT p_only_non_eqp)
       OR (upper(trim(asset_code)) !~ '^EQP/\d+/')
    ORDER BY created_at ASC, id ASC
    FOR UPDATE
  LOOP
    v_seq := public.fn_find_smallest_missing_seq(v_used_seqs);
    v_used_seqs := array_append(v_used_seqs, v_seq);

    v_abbr := public.fn_generate_machine_abbr(v_rec.asset_name);
    v_period := CASE
      WHEN COALESCE(v_rec.procurement_period, '') ~ '^\d{6}$' THEN v_rec.procurement_period
      ELSE '000000'
    END;
    v_bldg := COALESCE(
      NULLIF(upper(regexp_replace(trim(COALESCE(v_rec.building_code, '')), '[^A-Za-z0-9]+', '', 'g')), ''),
      public.fn_derive_building_short_code(v_rec.gedung_area, v_rec.divisi)
    );
    v_new_code := public.fn_build_equipment_id(v_seq, v_period, v_abbr, v_bldg);

    UPDATE public.master_assets
    SET
      legacy_machine_id = COALESCE(NULLIF(trim(legacy_machine_id), ''), v_rec.asset_code),
      asset_code = v_new_code,
      machine_abbr = v_abbr,
      equipment_prefix = v_abbr,
      procurement_period = v_period,
      building_code = v_bldg,
      numbering_mode = 'manual',
      updated_at = now()
    WHERE id = v_rec.id;

    UPDATE public.asset_specs
    SET id_mesin = v_new_code, updated_at = now()
    WHERE asset_id = v_rec.id;

    v_migrated := v_migrated + 1;
  END LOOP;

  -- Pastikan mesin yang sudah mode 'auto' tetap ter-index rapi tanpa tabrakan
  PERFORM public.fn_reindex_auto_assets();

  RETURN jsonb_build_object(
    'migrated_count', v_migrated
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_migrate_legacy_asset_codes(boolean) TO authenticated;

-- ----------------------------------------------------------------------------
-- 10. Perkuat Lookup QR Lapor Masalah agar QR lama/UUID tetap terhubung
-- ----------------------------------------------------------------------------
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
  status text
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
    a.status
  FROM public.master_assets a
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

COMMIT;
