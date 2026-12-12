-- ============================================================================
-- MTCCore LBI — Pemisahan Urutan Input Teknisi (`input_order`) vs Urutan
-- Laporan WA/PDF (`report_order`) + Master Grup Laporan Per Shift
-- (`monitoring_report_groups`)
-- Idempoten & aman dijalankan berulang.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Kolom `input_order` & `report_order` pada `public.monitoring_items`
-- ----------------------------------------------------------------------------
ALTER TABLE public.monitoring_items
  ADD COLUMN IF NOT EXISTS input_order integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS report_order integer NOT NULL DEFAULT 1;

-- Backfill report_order (global 1..N) dan input_order (1..N per kategori tab)
WITH ranked_report AS (
  SELECT
    id,
    ROW_NUMBER() OVER (ORDER BY sort_order ASC, created_at ASC, id ASC) AS r_ord
  FROM public.monitoring_items
  WHERE COALESCE(is_deleted, false) = false
),
ranked_input AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY
        CASE
          WHEN category = 'suhu' THEN 'suhu'
          WHEN jenis_shift = 'penuh' THEN 'penuh'
          ELSE 'sebagian'
        END
      ORDER BY sort_order ASC, created_at ASC, id ASC
    ) AS i_ord
  FROM public.monitoring_items
  WHERE COALESCE(is_deleted, false) = false
)
UPDATE public.monitoring_items mi
SET
  report_order = rr.r_ord,
  sort_order = rr.r_ord,
  input_order = ri.i_ord
FROM ranked_report rr
JOIN ranked_input ri ON ri.id = rr.id
WHERE mi.id = rr.id;

CREATE INDEX IF NOT EXISTS idx_monitoring_items_input_order
  ON public.monitoring_items (is_deleted, category, jenis_shift, input_order);

CREATE INDEX IF NOT EXISTS idx_monitoring_items_report_order
  ON public.monitoring_items (is_deleted, report_order);

-- ----------------------------------------------------------------------------
-- 2. Tabel `public.monitoring_report_groups` (Master Grup & Urutan Per Shift)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.monitoring_report_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  order_shift_1 integer NOT NULL DEFAULT 99,
  order_shift_2 integer NOT NULL DEFAULT 99,
  order_shift_3 integer NOT NULL DEFAULT 99,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Seed otomatis Master Grup dari `monitoring_items.group_name` yang ada
WITH distinct_groups AS (
  SELECT
    trim(group_name) AS g_name,
    MIN(report_order) AS min_ord
  FROM public.monitoring_items
  WHERE COALESCE(is_deleted, false) = false
    AND trim(COALESCE(group_name, '')) <> ''
  GROUP BY trim(group_name)
),
numbered_groups AS (
  SELECT
    g_name,
    ROW_NUMBER() OVER (ORDER BY min_ord ASC, g_name ASC) AS seq
  FROM distinct_groups
)
INSERT INTO public.monitoring_report_groups (
  name, order_shift_1, order_shift_2, order_shift_3, is_active
)
SELECT g_name, seq, seq, seq, true
FROM numbered_groups
ON CONFLICT (name) DO NOTHING;

ALTER TABLE public.monitoring_report_groups ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "monitoring_report_groups_select_auth" ON public.monitoring_report_groups;
CREATE POLICY "monitoring_report_groups_select_auth"
  ON public.monitoring_report_groups FOR SELECT TO authenticated
  USING (public.is_authenticated_active());

DROP POLICY IF EXISTS "monitoring_report_groups_write_admin" ON public.monitoring_report_groups;
CREATE POLICY "monitoring_report_groups_write_admin"
  ON public.monitoring_report_groups FOR ALL TO authenticated
  USING (public.is_admin_or_super())
  WITH CHECK (public.is_admin_or_super());

-- ----------------------------------------------------------------------------
-- 3. Perbarui `fn_resequence_monitoring_items` untuk jaga kedua urutan rapi
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_resequence_monitoring_items()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  WITH ranked_report AS (
    SELECT
      id,
      ROW_NUMBER() OVER (ORDER BY report_order ASC, sort_order ASC, created_at ASC, id ASC) AS r_ord
    FROM public.monitoring_items
    WHERE COALESCE(is_deleted, false) = false
  ),
  ranked_input AS (
    SELECT
      id,
      ROW_NUMBER() OVER (
        PARTITION BY
          CASE
            WHEN category = 'suhu' THEN 'suhu'
            WHEN jenis_shift = 'penuh' THEN 'penuh'
            ELSE 'sebagian'
          END
        ORDER BY input_order ASC, sort_order ASC, created_at ASC, id ASC
      ) AS i_ord
    FROM public.monitoring_items
    WHERE COALESCE(is_deleted, false) = false
  )
  UPDATE public.monitoring_items mi
  SET
    report_order = rr.r_ord,
    sort_order = rr.r_ord,
    input_order = ri.i_ord
  FROM ranked_report rr
  JOIN ranked_input ri ON ri.id = rr.id
  WHERE mi.id = rr.id
    AND (
      mi.report_order IS DISTINCT FROM rr.r_ord
      OR mi.sort_order IS DISTINCT FROM rr.r_ord
      OR mi.input_order IS DISTINCT FROM ri.i_ord
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. RPC Reorder Independen Per Scope (`all` = report_order, `suhu`/`sebagian`/`penuh` = input_order)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_reorder_monitoring_items_scoped(
  p_scope text,
  p_ordered_ids uuid[]
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_scope text;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin dan Admin yang dapat mengatur urutan titik monitoring.';
  END IF;

  IF p_ordered_ids IS NULL OR array_length(p_ordered_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'Daftar urutan item tidak boleh kosong.';
  END IF;

  v_scope := lower(trim(COALESCE(p_scope, 'all')));

  IF v_scope = 'all' THEN
    UPDATE public.monitoring_items AS mi
    SET report_order = ord.pos,
        sort_order = ord.pos,
        updated_at = now()
    FROM unnest(p_ordered_ids) WITH ORDINALITY AS ord(item_id, pos)
    WHERE mi.id = ord.item_id
      AND COALESCE(mi.is_deleted, false) = false;
  ELSIF v_scope IN ('suhu', 'sebagian', 'penuh') THEN
    UPDATE public.monitoring_items AS mi
    SET input_order = ord.pos,
        updated_at = now()
    FROM unnest(p_ordered_ids) WITH ORDINALITY AS ord(item_id, pos)
    WHERE mi.id = ord.item_id
      AND COALESCE(mi.is_deleted, false) = false
      AND (
        (v_scope = 'suhu' AND mi.category = 'suhu')
        OR (v_scope = 'sebagian' AND mi.category = 'energi' AND mi.jenis_shift = 'sebagian')
        OR (v_scope = 'penuh' AND mi.category = 'energi' AND mi.jenis_shift = 'penuh')
      );
  ELSE
    RAISE EXCEPTION 'Scope urutan tidak valid: %', p_scope;
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_reorder_monitoring_items_scoped(text, uuid[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.rpc_reorder_monitoring_items(
  p_ordered_ids uuid[]
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.rpc_reorder_monitoring_items_scoped('all', p_ordered_ids);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_reorder_monitoring_items(uuid[]) TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. Perbarui `rpc_admin_create_monitoring_item` & `rpc_admin_update_monitoring_item`
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.rpc_admin_create_monitoring_item(
  text, text, text, text, text, numeric, numeric, numeric, text, text, integer, boolean, text, boolean, text
);

CREATE OR REPLACE FUNCTION public.rpc_admin_create_monitoring_item(
  p_code text,
  p_name text,
  p_group_name text,
  p_category text DEFAULT 'suhu',
  p_unit text DEFAULT '°C',
  p_min_val numeric DEFAULT NULL,
  p_max_val numeric DEFAULT NULL,
  p_margin numeric DEFAULT 0,
  p_tipe_input text DEFAULT 'angka',
  p_opsi text DEFAULT '',
  p_desimal integer DEFAULT 1,
  p_kumulatif boolean DEFAULT false,
  p_jenis_shift text DEFAULT 'sebagian',
  p_is_active boolean DEFAULT true,
  p_area_zone text DEFAULT NULL
)
RETURNS public.monitoring_items
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user record;
  v_code text;
  v_name text;
  v_group text;
  v_cat text;
  v_zone text;
  v_tipe text;
  v_jenis text;
  v_sub text;
  v_next_report_order integer;
  v_next_input_order integer;
  v_next_group_order integer;
  v_inserted public.monitoring_items;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin dan Admin yang dapat menambah Master Titik Monitoring.';
  END IF;

  SELECT id, username, full_name
  INTO v_user
  FROM public.users
  WHERE auth_user_id = auth.uid()
    AND is_active = true
  LIMIT 1;

  IF v_user.id IS NULL THEN
    RAISE EXCEPTION 'Profil pengguna aktif tidak ditemukan.';
  END IF;

  v_name := trim(COALESCE(p_name, ''));
  v_cat := CASE WHEN lower(trim(COALESCE(p_category, 'suhu'))) = 'energi' THEN 'energi' ELSE 'suhu' END;
  v_zone := CASE
    WHEN p_area_zone IN ('Area Luar', 'Area Dalam') THEN p_area_zone
    WHEN v_cat = 'energi' THEN 'Area Luar'
    ELSE 'Area Dalam'
  END;
  v_group := COALESCE(NULLIF(trim(COALESCE(p_group_name, '')), ''), v_zone);
  v_code := upper(regexp_replace(trim(COALESCE(p_code, '')), '[^A-Za-z0-9_-]', '_', 'g'));

  IF length(v_name) < 2 THEN
    RAISE EXCEPTION 'Nama Titik / Mesin wajib diisi minimal 2 karakter.';
  END IF;
  IF length(v_code) < 2 THEN
    RAISE EXCEPTION 'Kode Sistem / ID Titik wajib diisi minimal 2 karakter.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.monitoring_items WHERE upper(code) = v_code) THEN
    RAISE EXCEPTION 'Kode Sistem "%" sudah digunakan titik lain.', v_code;
  END IF;

  v_tipe := CASE
    WHEN lower(trim(COALESCE(p_tipe_input, 'angka'))) IN ('angka', 'dropdown', 'pilihan')
      THEN lower(trim(p_tipe_input))
    ELSE 'angka'
  END;
  v_jenis := CASE WHEN v_cat = 'energi' AND lower(trim(COALESCE(p_jenis_shift, 'sebagian'))) = 'penuh' THEN 'penuh' ELSE 'sebagian' END;
  v_sub := CASE WHEN v_cat = 'energi' THEN (CASE WHEN v_jenis = 'penuh' THEN 'full' ELSE 'rutin' END) ELSE v_zone END;

  IF p_min_val IS NOT NULL AND p_max_val IS NOT NULL AND p_min_val >= p_max_val THEN
    RAISE EXCEPTION 'Batas Min (%) harus lebih kecil dari Batas Max (%).', p_min_val, p_max_val;
  END IF;

  -- Pastikan Master Grup ada
  SELECT COALESCE(MAX(GREATEST(order_shift_1, order_shift_2, order_shift_3)), 0) + 1
  INTO v_next_group_order
  FROM public.monitoring_report_groups;

  INSERT INTO public.monitoring_report_groups (name, order_shift_1, order_shift_2, order_shift_3, is_active)
  VALUES (v_group, v_next_group_order, v_next_group_order, v_next_group_order, true)
  ON CONFLICT (name) DO NOTHING;

  -- Hitung urutan akhir masing-masing secara independen
  SELECT COALESCE(MAX(report_order), 0) + 1
  INTO v_next_report_order
  FROM public.monitoring_items
  WHERE COALESCE(is_deleted, false) = false;

  SELECT COALESCE(MAX(input_order), 0) + 1
  INTO v_next_input_order
  FROM public.monitoring_items
  WHERE COALESCE(is_deleted, false) = false
    AND (
      (v_cat = 'suhu' AND category = 'suhu')
      OR (v_cat = 'energi' AND category = 'energi' AND jenis_shift = v_jenis)
    );

  INSERT INTO public.monitoring_items (
    code, name, group_name, sub_group, category, area_zone,
    unit, min_val, max_val, margin,
    sort_order, report_order, input_order,
    is_active, is_deleted,
    tipe_input, opsi, desimal, kumulatif, jenis_shift, updated_at
  ) VALUES (
    v_code, v_name, v_group, v_sub, v_cat, v_zone,
    trim(COALESCE(p_unit, '')), p_min_val, p_max_val, GREATEST(0, COALESCE(p_margin, 0)),
    v_next_report_order, v_next_report_order, v_next_input_order,
    COALESCE(p_is_active, true), false,
    v_tipe, trim(COALESCE(p_opsi, '')), LEAST(4, GREATEST(0, COALESCE(p_desimal, 1))),
    COALESCE(p_kumulatif, false), v_jenis, now()
  )
  RETURNING * INTO v_inserted;

  INSERT INTO public.audit_logs (
    user_id, username, aksi, modul, table_name, record_id, detail, new_data
  ) VALUES (
    v_user.id,
    v_user.username,
    'CREATE_MONITORING_ITEM',
    'monitoring_suhu',
    'monitoring_items',
    v_inserted.id::text,
    format('Tambah Master Titik %s [%s] (%s · %s · %s | input #%s, report #%s)', v_name, v_code, v_zone, v_group, v_cat, v_next_input_order, v_next_report_order),
    to_jsonb(v_inserted)
  );

  RETURN v_inserted;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_admin_create_monitoring_item(
  text, text, text, text, text, numeric, numeric, numeric, text, text, integer, boolean, text, boolean, text
) TO authenticated;

DROP FUNCTION IF EXISTS public.rpc_admin_update_monitoring_item(
  uuid, text, text, text, text, numeric, numeric, numeric, boolean, text, text, text
);

CREATE OR REPLACE FUNCTION public.rpc_admin_update_monitoring_item(
  p_item_id uuid,
  p_name text,
  p_group_name text,
  p_category text,
  p_unit text,
  p_min_val numeric DEFAULT NULL,
  p_max_val numeric DEFAULT NULL,
  p_margin numeric DEFAULT 0,
  p_is_active boolean DEFAULT true,
  p_code text DEFAULT NULL,
  p_area_zone text DEFAULT NULL,
  p_jenis_shift text DEFAULT NULL,
  p_report_order integer DEFAULT NULL,
  p_input_order integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user record;
  v_old record;
  v_clean_name text;
  v_clean_group text;
  v_clean_cat text;
  v_clean_unit text;
  v_clean_zone text;
  v_clean_jenis text;
  v_next_code text;
  v_next_report_order integer;
  v_next_input_order integer;
  v_next_group_order integer;
  v_cat_changed boolean;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin dan Admin yang dapat mengubah Master Titik.';
  END IF;

  v_clean_name := trim(COALESCE(p_name, ''));
  v_clean_group := trim(COALESCE(p_group_name, ''));
  v_clean_cat := lower(trim(COALESCE(p_category, 'suhu')));
  v_clean_unit := trim(COALESCE(p_unit, ''));

  IF length(v_clean_name) < 2 THEN
    RAISE EXCEPTION 'Nama Titik / Mesin wajib diisi minimal 2 karakter.';
  END IF;
  IF length(v_clean_group) < 2 THEN
    RAISE EXCEPTION 'Nama Grup / Area wajib diisi minimal 2 karakter.';
  END IF;
  IF v_clean_cat NOT IN ('suhu', 'energi') THEN
    RAISE EXCEPTION 'Kategori tidak valid (harus suhu atau energi): %', v_clean_cat;
  END IF;
  IF p_min_val IS NOT NULL AND p_max_val IS NOT NULL AND p_min_val >= p_max_val THEN
    RAISE EXCEPTION 'Batas Min (%) harus lebih kecil dari Batas Max (%).', p_min_val, p_max_val;
  END IF;

  SELECT id, username, full_name, role
  INTO v_user
  FROM public.users
  WHERE auth_user_id = auth.uid()
    AND is_active = true
  LIMIT 1;

  IF v_user.id IS NULL THEN
    RAISE EXCEPTION 'Profil pengguna aktif tidak ditemukan.';
  END IF;

  SELECT *
  INTO v_old
  FROM public.monitoring_items
  WHERE id = p_item_id
  FOR UPDATE;

  IF v_old.id IS NULL THEN
    RAISE EXCEPTION 'Master titik (%) tidak ditemukan.', p_item_id;
  END IF;

  v_clean_zone := CASE
    WHEN p_area_zone IN ('Area Luar', 'Area Dalam') THEN p_area_zone
    ELSE v_old.area_zone
  END;

  v_clean_jenis := CASE
    WHEN v_clean_cat = 'suhu' THEN 'sebagian'
    WHEN p_jenis_shift IN ('sebagian', 'penuh') THEN p_jenis_shift
    ELSE v_old.jenis_shift
  END;

  v_next_code := v_old.code;
  IF p_code IS NOT NULL AND trim(p_code) <> '' AND upper(trim(p_code)) <> v_old.code THEN
    IF NOT public.is_super_admin() THEN
      RAISE EXCEPTION 'Hanya Super Admin yang diizinkan mengubah Kode Sistem / ID Titik.';
    END IF;
    v_next_code := upper(trim(p_code));
    IF v_next_code !~ '^[A-Z0-9_-]{2,40}$' THEN
      RAISE EXCEPTION 'Kode Sistem harus 2-40 karakter (huruf besar, angka, _ atau -): %', v_next_code;
    END IF;
    IF EXISTS (SELECT 1 FROM public.monitoring_items WHERE code = v_next_code AND id <> p_item_id) THEN
      RAISE EXCEPTION 'Kode Sistem "%" sudah dipakai titik lain.', v_next_code;
    END IF;
  END IF;

  -- Pastikan grup terdaftar di monitoring_report_groups
  SELECT COALESCE(MAX(GREATEST(order_shift_1, order_shift_2, order_shift_3)), 0) + 1
  INTO v_next_group_order
  FROM public.monitoring_report_groups;

  INSERT INTO public.monitoring_report_groups (name, order_shift_1, order_shift_2, order_shift_3, is_active)
  VALUES (v_clean_group, v_next_group_order, v_next_group_order, v_next_group_order, true)
  ON CONFLICT (name) DO NOTHING;

  v_next_report_order := COALESCE(NULLIF(p_report_order, 0), v_old.report_order);

  v_cat_changed := (v_old.category <> v_clean_cat)
    OR (v_clean_cat = 'energi' AND v_old.jenis_shift <> v_clean_jenis);

  IF p_input_order IS NOT NULL AND p_input_order > 0 THEN
    v_next_input_order := p_input_order;
  ELSIF v_cat_changed THEN
    SELECT COALESCE(MAX(input_order), 0) + 1
    INTO v_next_input_order
    FROM public.monitoring_items
    WHERE COALESCE(is_deleted, false) = false
      AND id <> p_item_id
      AND (
        (v_clean_cat = 'suhu' AND category = 'suhu')
        OR (v_clean_cat = 'energi' AND category = 'energi' AND jenis_shift = v_clean_jenis)
      );
  ELSE
    v_next_input_order := v_old.input_order;
  END IF;

  UPDATE public.monitoring_items
  SET
    code = v_next_code,
    name = v_clean_name,
    group_name = v_clean_group,
    category = v_clean_cat,
    area_zone = v_clean_zone,
    jenis_shift = v_clean_jenis,
    sub_group = CASE WHEN v_clean_cat = 'energi' THEN (CASE WHEN v_clean_jenis = 'penuh' THEN 'full' ELSE 'rutin' END) ELSE v_old.sub_group END,
    unit = v_clean_unit,
    min_val = p_min_val,
    max_val = p_max_val,
    margin = COALESCE(p_margin, 0),
    report_order = v_next_report_order,
    sort_order = v_next_report_order,
    input_order = v_next_input_order,
    is_active = COALESCE(p_is_active, true),
    updated_at = now()
  WHERE id = p_item_id;

  IF v_cat_changed THEN
    PERFORM public.fn_resequence_monitoring_items();
  END IF;

  INSERT INTO public.audit_logs (
    user_id, username, aksi, modul, table_name, record_id, detail, old_data, new_data
  ) VALUES (
    v_user.id,
    v_user.username,
    'UPDATE_MONITORING_ITEM',
    'monitoring_suhu',
    'monitoring_items',
    p_item_id::text,
    format(
      'Update Master Titik %s [%s] -> %s [%s] (%s · %s · %s)',
      v_old.name, v_old.code, v_clean_name, v_next_code, v_clean_zone, v_clean_group, v_clean_cat
    ),
    jsonb_build_object(
      'code', v_old.code,
      'name', v_old.name,
      'group_name', v_old.group_name,
      'area_zone', v_old.area_zone,
      'category', v_old.category,
      'jenis_shift', v_old.jenis_shift,
      'report_order', v_old.report_order,
      'input_order', v_old.input_order,
      'is_active', v_old.is_active
    ),
    jsonb_build_object(
      'code', v_next_code,
      'name', v_clean_name,
      'group_name', v_clean_group,
      'area_zone', v_clean_zone,
      'category', v_clean_cat,
      'jenis_shift', v_clean_jenis,
      'report_order', v_next_report_order,
      'input_order', v_next_input_order,
      'is_active', COALESCE(p_is_active, true),
      'updated_by', v_user.full_name
    )
  );

  RETURN jsonb_build_object(
    'id', p_item_id,
    'code', v_next_code,
    'name', v_clean_name,
    'group_name', v_clean_group,
    'area_zone', v_clean_zone,
    'category', v_clean_cat,
    'jenis_shift', v_clean_jenis,
    'report_order', v_next_report_order,
    'input_order', v_next_input_order,
    'unit', v_clean_unit
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_admin_update_monitoring_item(
  uuid, text, text, text, text, numeric, numeric, numeric, boolean, text, text, text, integer, integer
) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. RPC Simpan Master Grup Laporan & Urutan Per Shift
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_save_monitoring_report_groups(
  p_groups jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user record;
  v_elem jsonb;
  v_id uuid;
  v_name text;
  v_s1 integer;
  v_s2 integer;
  v_s3 integer;
  v_active boolean;
  v_count integer := 0;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin dan Admin yang dapat mengatur Urutan Grup Laporan.';
  END IF;

  SELECT id, username, full_name
  INTO v_user
  FROM public.users
  WHERE auth_user_id = auth.uid()
    AND is_active = true
  LIMIT 1;

  IF v_user.id IS NULL THEN
    RAISE EXCEPTION 'Profil pengguna aktif tidak ditemukan.';
  END IF;

  IF p_groups IS NULL OR jsonb_typeof(p_groups) <> 'array' THEN
    RAISE EXCEPTION 'Data grup laporan tidak valid.';
  END IF;

  FOR v_elem IN SELECT * FROM jsonb_array_elements(p_groups)
  LOOP
    v_name := trim(COALESCE(v_elem ->> 'name', ''));
    IF v_name = '' THEN
      CONTINUE;
    END IF;

    v_s1 := GREATEST(1, COALESCE(NULLIF(v_elem ->> 'order_shift_1', '')::integer, 99));
    v_s2 := GREATEST(1, COALESCE(NULLIF(v_elem ->> 'order_shift_2', '')::integer, 99));
    v_s3 := GREATEST(1, COALESCE(NULLIF(v_elem ->> 'order_shift_3', '')::integer, 99));
    v_active := COALESCE((v_elem ->> 'is_active')::boolean, true);
    v_id := NULLIF(trim(COALESCE(v_elem ->> 'id', '')), '')::uuid;

    IF v_id IS NOT NULL THEN
      UPDATE public.monitoring_report_groups
      SET
        name = v_name,
        order_shift_1 = v_s1,
        order_shift_2 = v_s2,
        order_shift_3 = v_s3,
        is_active = v_active,
        updated_at = now()
      WHERE id = v_id;
    ELSE
      INSERT INTO public.monitoring_report_groups (
        name, order_shift_1, order_shift_2, order_shift_3, is_active, updated_at
      ) VALUES (
        v_name, v_s1, v_s2, v_s3, v_active, now()
      )
      ON CONFLICT (name) DO UPDATE
      SET
        order_shift_1 = EXCLUDED.order_shift_1,
        order_shift_2 = EXCLUDED.order_shift_2,
        order_shift_3 = EXCLUDED.order_shift_3,
        is_active = EXCLUDED.is_active,
        updated_at = now();
    END IF;

    v_count := v_count + 1;
  END LOOP;

  INSERT INTO public.audit_logs (
    user_id, username, aksi, modul, table_name, record_id, detail, new_data
  ) VALUES (
    v_user.id,
    v_user.username,
    'UPDATE_MONITORING_REPORT_GROUPS',
    'monitoring_suhu',
    'monitoring_report_groups',
    'batch',
    format('Update Master Grup Laporan WA/PDF (%s grup)', v_count),
    p_groups
  );

  RETURN jsonb_build_object('saved_count', v_count);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_save_monitoring_report_groups(jsonb) TO authenticated;

-- Tambahkan ke Supabase Realtime publication
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'monitoring_report_groups'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.monitoring_report_groups;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;
