-- ============================================================================
-- MTCCore LBI — FASE 5: Layout LBI Multi-Layer & Edit Layout Web-CAD
-- (3 Area: LBI 1, LBI 2 - Mandu, LBI 2 - Seaweed;
--  6 Layer: Penerangan, EMG Lamp, CCTV, Panel Listrik, AC Unit, Air Curtain;
--  Deteksi Wear >=80% via View PostgreSQL; Inspeksi MON-LMP-xxx;
--  Penggantian Komponen Atomik Potong Stok + Activity Log; Web-CAD Admin Only)
-- Idempoten & aman dijalankan berulang di Supabase SQL Editor.
-- ============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Tabel Master Area Denah (`public.lbi_areas`)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.lbi_areas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  area_key text NOT NULL UNIQUE CHECK (area_key IN ('lbi1', 'lbi2_mandu', 'lbi2_seaweed')),
  title text NOT NULL,
  gedung text NOT NULL DEFAULT 'LBI 1',
  canvas_width integer NOT NULL DEFAULT 1320 CHECK (canvas_width > 0),
  canvas_height integer NOT NULL DEFAULT 820 CHECK (canvas_height > 0),
  sort_order integer NOT NULL DEFAULT 1,
  typography jsonb NOT NULL DEFAULT '{"roomFontFamily":"''Inter'', sans-serif","lampFontFamily":"''JetBrains Mono'', monospace","lampFontSize":8,"roomFontSize":11}'::jsonb,
  monitor_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Seed 3 Area Baku PT Laukita Bersama Indonesia (idempoten)
INSERT INTO public.lbi_areas (area_key, title, gedung, canvas_width, canvas_height, sort_order)
VALUES
  ('lbi1', 'LBI 1', 'LBI 1', 1320, 820, 1),
  ('lbi2_mandu', 'LBI 2 - Mandu', 'LBI 2', 1320, 820, 2),
  ('lbi2_seaweed', 'LBI 2 - Seaweed', 'LBI 2', 1320, 820, 3)
ON CONFLICT (area_key) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 2. Tabel Geometri Partisi Web-CAD (`public.lbi_cad_shapes`)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.lbi_cad_shapes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  area_id uuid NOT NULL REFERENCES public.lbi_areas(id) ON DELETE CASCADE,
  shape_code text NOT NULL,
  shape_type text NOT NULL CHECK (shape_type IN ('rect', 'line', 'door', 'pencil')),
  x numeric NOT NULL DEFAULT 0,
  y numeric NOT NULL DEFAULT 0,
  w numeric NOT NULL DEFAULT 0,
  h numeric NOT NULL DEFAULT 0,
  x1 numeric NOT NULL DEFAULT 0,
  y1 numeric NOT NULL DEFAULT 0,
  x2 numeric NOT NULL DEFAULT 0,
  y2 numeric NOT NULL DEFAULT 0,
  size numeric NOT NULL DEFAULT 24,
  rotation numeric NOT NULL DEFAULT 0,
  flip boolean NOT NULL DEFAULT false,
  points jsonb NOT NULL DEFAULT '[]'::jsonb,
  stroke text NOT NULL DEFAULT '#475569',
  stroke_width numeric NOT NULL DEFAULT 2,
  fill text NOT NULL DEFAULT 'none',
  dashed boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_lbi_cad_shapes_area_code UNIQUE (area_id, shape_code)
);

CREATE INDEX IF NOT EXISTS idx_lbi_cad_shapes_area ON public.lbi_cad_shapes (area_id, sort_order);

ALTER TABLE public.lbi_cad_shapes
  ADD COLUMN IF NOT EXISTS flip boolean NOT NULL DEFAULT false;

-- ----------------------------------------------------------------------------
-- 3. Tabel Label Ruangan Denah (`public.lbi_room_labels`)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.lbi_room_labels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  area_id uuid NOT NULL REFERENCES public.lbi_areas(id) ON DELETE CASCADE,
  label_code text NOT NULL,
  name text NOT NULL,
  x_pct numeric NOT NULL DEFAULT 10 CHECK (x_pct >= 0 AND x_pct <= 100),
  y_pct numeric NOT NULL DEFAULT 10 CHECK (y_pct >= 0 AND y_pct <= 100),
  custom_font_size integer NOT NULL DEFAULT 11 CHECK (custom_font_size BETWEEN 6 AND 40),
  rotation numeric NOT NULL DEFAULT 0,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_lbi_room_labels_area_code UNIQUE (area_id, label_code)
);

CREATE INDEX IF NOT EXISTS idx_lbi_room_labels_area ON public.lbi_room_labels (area_id, sort_order);

-- ----------------------------------------------------------------------------
-- 4. Tabel Master Spesifikasi Komponen 6 Layer (`public.lbi_master_specs`)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.lbi_master_specs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  spec_code text NOT NULL UNIQUE,
  layer_key text NOT NULL CHECK (layer_key IN ('penerangan', 'emg_lamp', 'cctv', 'panel_listrik', 'ac_unit', 'air_curtain')),
  name text NOT NULL,
  item_type text NOT NULL,
  brand text NOT NULL DEFAULT '',
  watt text NOT NULL DEFAULT '',
  target_hours numeric NOT NULL DEFAULT 12000 CHECK (target_hours >= 0),
  sparepart_id uuid REFERENCES public.master_spareparts(id) ON DELETE SET NULL,
  kode_part text NOT NULL DEFAULT '',
  default_props jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_lbi_master_specs_layer ON public.lbi_master_specs (layer_key, is_active);

-- Seed Master Spesifikasi Awal (termasuk AC Unit & Air Curtain)
INSERT INTO public.lbi_master_specs (spec_code, layer_key, name, item_type, brand, watt, target_hours, default_props)
VALUES
  ('m1', 'penerangan', 'TL LED 2x18W Philips (H)', 'tl_h', 'Philips', '2x18W', 15000, '{"dailyHours":16,"pcs":2}'::jsonb),
  ('m2', 'penerangan', 'TL LED 2x18W Ecova (V)', 'tl_v', 'Ecova', '2x18W', 12000, '{"dailyHours":16,"pcs":2}'::jsonb),
  ('m3', 'penerangan', 'TL LED Single Tube 18W', 'tl1_h', 'Philips', '18W', 15000, '{"dailyHours":16,"pcs":1}'::jsonb),
  ('m5', 'penerangan', 'Cold Storage Highbay Square IP66', 'square', 'Philips', '40W', 25000, '{"dailyHours":24,"pcs":1}'::jsonb),
  ('m6', 'penerangan', 'LED Downlight 9W', 'downlight', 'Philips', '9W', 15000, '{"dailyHours":12,"pcs":1}'::jsonb),
  ('m7', 'penerangan', 'LED Bulb 15W', 'bulb', 'Philips', '15W', 10000, '{"dailyHours":12,"pcs":1}'::jsonb),
  ('m8', 'penerangan', 'Floodlight / Lampu Tembak 50W', 'floodlight', 'Philips', '50W', 20000, '{"dailyHours":12,"pcs":1}'::jsonb),
  ('emg_std', 'emg_lamp', 'Emergency Twin Spot LED 180m', 'emg_twin', 'Philips', '2x3W', 17520, '{"backupMinutes":180,"batteryLifeMonths":24}'::jsonb),
  ('emg_exit_std', 'emg_lamp', 'Emergency Exit Sign LED', 'emg_exit', 'Philips', '3W', 17520, '{"backupMinutes":180,"batteryLifeMonths":24}'::jsonb),
  ('cctv_dome_std', 'cctv', 'CCTV IP Dome 4MP', 'cctv_dome', 'Hikvision', '12W', 35000, '{"dailyHours":24,"nvrChannel":""}'::jsonb),
  ('cctv_bullet_std', 'cctv', 'CCTV IP Bullet Outdoor 4MP', 'cctv_bullet', 'Hikvision', '15W', 35000, '{"dailyHours":24,"nvrChannel":""}'::jsonb),
  ('pnl_sdp_std', 'panel_listrik', 'Sub Distribution Panel (SDP) 380V', 'pnl_sdp', 'Schneider', '', 2160, '{"ratingA":100,"voltage":380,"thermoIntervalDays":90,"loadA":0}'::jsonb),
  ('ac_split_2pk', 'ac_unit', 'AC Split Wall 2 PK R32', 'ac_indoor', 'Daikin', '1800W', 8760, '{"kapasitas":"2 PK","freon":"R32","jadwal_pm":"Bulanan","dailyHours":16}'::jsonb),
  ('ac_standing_5pk', 'ac_unit', 'AC Floor Standing 5 PK R410A', 'ac_standing', 'Daikin', '4500W', 8760, '{"kapasitas":"5 PK","freon":"R410A","jadwal_pm":"Bulanan","dailyHours":16}'::jsonb),
  ('air_curtain_120', 'air_curtain', 'Air Curtain Industrial 120 cm', 'air_curtain', 'Panasonic', '220W', 8760, '{"kapasitas":"120 cm / 1800 m3/h","freon":"Non-Freon","jadwal_pm":"Triwulan","dailyHours":16}'::jsonb)
ON CONFLICT (spec_code) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 5. Tabel Titik Komponen 6 Layer (`public.lbi_layout_items`)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.lbi_layout_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  area_id uuid NOT NULL REFERENCES public.lbi_areas(id) ON DELETE CASCADE,
  layer_key text NOT NULL CHECK (layer_key IN ('penerangan', 'emg_lamp', 'cctv', 'panel_listrik', 'ac_unit', 'air_curtain')),
  item_code text NOT NULL,
  item_type text NOT NULL,
  room_name text NOT NULL DEFAULT '',
  x_pct numeric NOT NULL DEFAULT 50 CHECK (x_pct >= 0 AND x_pct <= 100),
  y_pct numeric NOT NULL DEFAULT 50 CHECK (y_pct >= 0 AND y_pct <= 100),
  rotation numeric NOT NULL DEFAULT 0,
  scale numeric NOT NULL DEFAULT 1 CHECK (scale >= 0.3 AND scale <= 4),
  status text NOT NULL DEFAULT 'normal' CHECK (status IN ('normal', 'warning', 'broken', 'off')),
  master_spec_id uuid REFERENCES public.lbi_master_specs(id) ON DELETE SET NULL,
  sparepart_id uuid REFERENCES public.master_spareparts(id) ON DELETE SET NULL,
  asset_id uuid REFERENCES public.master_assets(id) ON DELETE SET NULL,
  pm_plan_id uuid REFERENCES public.pm_plans(id) ON DELETE SET NULL,
  spec_name text NOT NULL DEFAULT '',
  brand text NOT NULL DEFAULT '',
  model text NOT NULL DEFAULT '',
  watt text NOT NULL DEFAULT '',
  installed_at date NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Jakarta')::date),
  daily_hours numeric NOT NULL DEFAULT 16 CHECK (daily_hours >= 0 AND daily_hours <= 24),
  target_hours numeric NOT NULL DEFAULT 12000 CHECK (target_hours >= 0),
  pcs integer NOT NULL DEFAULT 1 CHECK (pcs >= 1),
  rusak_pcs integer NOT NULL DEFAULT 0 CHECK (rusak_pcs >= 0),
  extra_props jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_lbi_layout_items_area_layer_code UNIQUE (area_id, layer_key, item_code)
);

CREATE INDEX IF NOT EXISTS idx_lbi_items_area_layer ON public.lbi_layout_items (area_id, layer_key);
CREATE INDEX IF NOT EXISTS idx_lbi_items_asset ON public.lbi_layout_items (asset_id) WHERE asset_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_lbi_items_sparepart ON public.lbi_layout_items (sparepart_id) WHERE sparepart_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_lbi_items_status ON public.lbi_layout_items (status);

-- ----------------------------------------------------------------------------
-- 6. Tabel Laporan & Detail Inspeksi (`MON-LMP-xxxx`)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.lbi_inspection_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_code text NOT NULL UNIQUE,
  area_id uuid NOT NULL REFERENCES public.lbi_areas(id) ON DELETE CASCADE,
  layer_key text NOT NULL CHECK (layer_key IN ('penerangan', 'emg_lamp', 'cctv', 'panel_listrik', 'ac_unit', 'air_curtain', 'all')),
  inspection_date date NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Jakarta')::date),
  shift integer NOT NULL DEFAULT 1 CHECK (shift BETWEEN 1 AND 3),
  inspector_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  inspector_name text NOT NULL DEFAULT '',
  total_items integer NOT NULL DEFAULT 0,
  normal_count integer NOT NULL DEFAULT 0,
  warning_count integer NOT NULL DEFAULT 0,
  broken_count integer NOT NULL DEFAULT 0,
  notes text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'Selesai' CHECK (status IN ('Draft', 'Selesai')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_lbi_inspections_date ON public.lbi_inspection_reports (inspection_date DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lbi_inspections_area ON public.lbi_inspection_reports (area_id, layer_key);

CREATE TABLE IF NOT EXISTS public.lbi_inspection_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id uuid NOT NULL REFERENCES public.lbi_inspection_reports(id) ON DELETE CASCADE,
  layout_item_id uuid REFERENCES public.lbi_layout_items(id) ON DELETE SET NULL,
  item_code text NOT NULL,
  room_name text NOT NULL DEFAULT '',
  condition_status text NOT NULL DEFAULT 'normal' CHECK (condition_status IN ('normal', 'warning', 'broken', 'off')),
  checked boolean NOT NULL DEFAULT true,
  checklist_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  wear_pct numeric NOT NULL DEFAULT 0,
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_lbi_inspection_items_report ON public.lbi_inspection_items (report_id);
CREATE INDEX IF NOT EXISTS idx_lbi_inspection_items_layout ON public.lbi_inspection_items (layout_item_id);

-- ----------------------------------------------------------------------------
-- 7. Tabel Riwayat Penggantian Komponen (`RH-xxxx`)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.lbi_replacement_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  replacement_code text NOT NULL UNIQUE,
  layout_item_id uuid REFERENCES public.lbi_layout_items(id) ON DELETE SET NULL,
  area_id uuid NOT NULL REFERENCES public.lbi_areas(id) ON DELETE CASCADE,
  layer_key text NOT NULL CHECK (layer_key IN ('penerangan', 'emg_lamp', 'cctv', 'panel_listrik', 'ac_unit', 'air_curtain')),
  item_code text NOT NULL,
  room_name text NOT NULL DEFAULT '',
  replaced_at timestamptz NOT NULL DEFAULT now(),
  action_type text NOT NULL DEFAULT 'ganti_komponen' CHECK (action_type IN ('ganti_komponen', 'ganti_baterai', 'perbaikan', 'reset_jam')),
  reason text NOT NULL DEFAULT '',
  sparepart_id uuid REFERENCES public.master_spareparts(id) ON DELETE SET NULL,
  sparepart_code text NOT NULL DEFAULT '',
  sparepart_name text NOT NULL DEFAULT '',
  qty_used numeric NOT NULL DEFAULT 0 CHECK (qty_used >= 0),
  previous_installed_at date,
  previous_hours numeric NOT NULL DEFAULT 0,
  activity_log_id uuid REFERENCES public.activity_logs(id) ON DELETE SET NULL,
  activity_code text NOT NULL DEFAULT '',
  sparepart_tx_id uuid REFERENCES public.sparepart_transactions(id) ON DELETE SET NULL,
  mutasi_code text NOT NULL DEFAULT '',
  performed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  performed_by_name text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_lbi_replacements_date ON public.lbi_replacement_history (replaced_at DESC);
CREATE INDEX IF NOT EXISTS idx_lbi_replacements_item ON public.lbi_replacement_history (layout_item_id);
CREATE INDEX IF NOT EXISTS idx_lbi_replacements_area ON public.lbi_replacement_history (area_id, layer_key);

-- ----------------------------------------------------------------------------
-- 8. SQL View Deterministik Kesehatan & Wear >=80% (`public.v_lbi_items_health`)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_lbi_items_health AS
WITH base AS (
  SELECT
    i.*,
    a.area_key,
    a.title AS area_title,
    a.gedung AS area_gedung,
    ms.spec_code AS master_spec_code,
    ms.name AS master_spec_name,
    sp.part_code AS sparepart_code,
    sp.part_name AS sparepart_name,
    sp.current_stock AS sparepart_stock,
    sp.unit AS sparepart_unit,
    ma.asset_code AS linked_asset_code,
    ma.asset_name AS linked_asset_name,
    ma.status AS linked_asset_status,
    pp.plan_code AS linked_pm_plan_code,
    pp.frekuensi AS linked_pm_frekuensi,
    ((now() AT TIME ZONE 'Asia/Jakarta')::date) AS today_wib
  FROM public.lbi_layout_items i
  JOIN public.lbi_areas a ON a.id = i.area_id
  LEFT JOIN public.lbi_master_specs ms ON ms.id = i.master_spec_id
  LEFT JOIN public.master_spareparts sp ON sp.id = COALESCE(i.sparepart_id, ms.sparepart_id)
  LEFT JOIN public.master_assets ma ON ma.id = i.asset_id
  LEFT JOIN public.pm_plans pp ON pp.id = i.pm_plan_id
),
calc AS (
  SELECT
    b.*,
    CASE
      WHEN b.layer_key = 'emg_lamp' THEN
        GREATEST(
          0,
          (b.today_wib - COALESCE(
            CASE
              WHEN (b.extra_props ->> 'batteryDate') ~ '^\d{4}-\d{2}-\d{2}$'
                THEN (b.extra_props ->> 'batteryDate')::date
              ELSE NULL
            END,
            b.installed_at
          ))
        )::numeric * 24
      WHEN b.layer_key = 'panel_listrik' THEN
        GREATEST(
          0,
          (b.today_wib - COALESCE(
            CASE
              WHEN (b.extra_props ->> 'lastThermoDate') ~ '^\d{4}-\d{2}-\d{2}$'
                THEN (b.extra_props ->> 'lastThermoDate')::date
              ELSE NULL
            END,
            b.installed_at
          ))
        )::numeric * 24
      ELSE
        GREATEST(0, (b.today_wib - b.installed_at))::numeric * COALESCE(b.daily_hours, 16)
    END AS jam_terpakai_calc,
    CASE
      WHEN b.layer_key = 'emg_lamp' THEN
        GREATEST(
          1,
          COALESCE(
            NULLIF(regexp_replace(COALESCE(b.extra_props ->> 'batteryLifeMonths', ''), '[^0-9.]', '', 'g'), '')::numeric,
            24
          ) * 30 * 24
        )
      WHEN b.layer_key = 'panel_listrik' THEN
        GREATEST(
          1,
          COALESCE(
            NULLIF(regexp_replace(COALESCE(b.extra_props ->> 'thermoIntervalDays', ''), '[^0-9.]', '', 'g'), '')::numeric,
            90
          ) * 24
        )
      ELSE
        NULLIF(b.target_hours, 0)
    END AS effective_target_hours
  FROM base b
),
scored AS (
  SELECT
    c.*,
    ROUND(c.jam_terpakai_calc, 1) AS jam_terpakai,
    CASE
      WHEN c.effective_target_hours IS NULL OR c.effective_target_hours <= 0 THEN 0::numeric
      ELSE ROUND(LEAST(999::numeric, (c.jam_terpakai_calc / c.effective_target_hours) * 100), 1)
    END AS wear_pct
  FROM calc c
)
SELECT
  s.id,
  s.area_id,
  s.area_key,
  s.area_title,
  s.area_gedung,
  s.layer_key,
  s.item_code,
  s.item_type,
  s.room_name,
  s.x_pct,
  s.y_pct,
  s.rotation,
  s.scale,
  s.status,
  s.master_spec_id,
  s.master_spec_code,
  s.master_spec_name,
  s.sparepart_id,
  s.sparepart_code,
  s.sparepart_name,
  s.sparepart_stock,
  s.sparepart_unit,
  s.asset_id,
  s.linked_asset_code,
  s.linked_asset_name,
  s.linked_asset_status,
  s.pm_plan_id,
  s.linked_pm_plan_code,
  s.linked_pm_frekuensi,
  s.spec_name,
  s.brand,
  s.model,
  s.watt,
  s.installed_at,
  s.daily_hours,
  s.target_hours,
  s.effective_target_hours,
  s.pcs,
  s.rusak_pcs,
  s.extra_props,
  s.jam_terpakai,
  s.wear_pct,
  CASE
    WHEN s.status = 'off' THEN 'off'
    WHEN s.status = 'broken' OR (s.pcs > 0 AND s.rusak_pcs >= s.pcs) THEN 'broken'
    WHEN s.status = 'warning' OR s.wear_pct >= 80 OR (s.rusak_pcs > 0 AND s.rusak_pcs < s.pcs) THEN 'warning'
    ELSE 'normal'
  END AS effective_condition,
  s.created_at,
  s.updated_at
FROM scored s;

-- ----------------------------------------------------------------------------
-- 9. Helper Generator Kode Berurutan Atomik (MON-LMP-xxxx & RH-xxxx)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_next_lbi_inspection_code()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_next_seq integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('lbi_inspection_code_gen'));
  SELECT COALESCE(MAX((regexp_match(report_code, '(\d+)$'))[1]::integer), 0) + 1
  INTO v_next_seq
  FROM public.lbi_inspection_reports
  WHERE report_code ~ '^MON-LMP-\d+$';
  RETURN 'MON-LMP-' || lpad(v_next_seq::text, 4, '0');
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_next_lbi_replacement_code()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_next_seq integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('lbi_replacement_code_gen'));
  SELECT COALESCE(MAX((regexp_match(replacement_code, '(\d+)$'))[1]::integer), 0) + 1
  INTO v_next_seq
  FROM public.lbi_replacement_history
  WHERE replacement_code ~ '^RH-\d+$';
  RETURN 'RH-' || lpad(v_next_seq::text, 4, '0');
END;
$$;

-- ----------------------------------------------------------------------------
-- 10. RPC Atomik: Penggantian Komponen Layout LBI (Potong Stok + Activity Log)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_lbi_replace_component(
  p_layout_item_id uuid,
  p_action_type text DEFAULT 'ganti_komponen',
  p_reason text DEFAULT '',
  p_sparepart_id uuid DEFAULT NULL,
  p_qty_used numeric DEFAULT 0,
  p_notes text DEFAULT '',
  p_new_spec_name text DEFAULT NULL,
  p_new_brand text DEFAULT NULL,
  p_new_installed_at date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_user_name text;
  v_item record;
  v_area record;
  v_part record;
  v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_now_wib timestamp := (now() AT TIME ZONE 'Asia/Jakarta');
  v_eff_date date;
  v_shift integer;
  v_rh_code text;
  v_mutasi_code text := '';
  v_tx_id uuid := NULL;
  v_act_id uuid := NULL;
  v_act_code text := '';
  v_next_log integer;
  v_ym text;
  v_act_seq integer;
  v_prev_hours numeric := 0;
  v_allow_minus boolean := false;
  v_allow_raw text;
  v_qty numeric := GREATEST(0, COALESCE(p_qty_used, 0));
  v_new_stock numeric := NULL;
  v_extra jsonb;
  v_part_used jsonb := '[]'::jsonb;
  v_replacement_id uuid;
  v_asset record;
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya role operasional MTC yang dapat mencatat penggantian komponen Layout LBI.';
  END IF;

  IF p_action_type NOT IN ('ganti_komponen', 'ganti_baterai', 'perbaikan', 'reset_jam') THEN
    RAISE EXCEPTION 'Jenis aksi penggantian tidak valid: %', p_action_type;
  END IF;

  v_user_id := public.get_current_app_user_id();
  SELECT COALESCE(full_name, username, 'Petugas MTC')
  INTO v_user_name
  FROM public.users
  WHERE id = v_user_id;
  v_user_name := COALESCE(v_user_name, 'Petugas MTC');

  -- Kunci baris item Layout LBI (FOR UPDATE)
  SELECT * INTO v_item
  FROM public.lbi_layout_items
  WHERE id = p_layout_item_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Titik komponen Layout LBI tidak ditemukan.';
  END IF;

  SELECT * INTO v_area FROM public.lbi_areas WHERE id = v_item.area_id;
  v_eff_date := COALESCE(p_new_installed_at, v_today);

  -- Hitung jam pemakaian sebelumnya
  v_prev_hours := GREATEST(0, (v_today - v_item.installed_at))::numeric * COALESCE(v_item.daily_hours, 16);

  -- Generate kode RH-xxxx atomik
  v_rh_code := public.fn_next_lbi_replacement_code();

  -- Jika ada pemakaian sparepart, potong stok atomik dengan FOR UPDATE
  IF p_sparepart_id IS NOT NULL AND v_qty > 0 THEN
    PERFORM public.fn_check_gudang_lock_date(v_today);

    SELECT value #>> '{}' INTO v_allow_raw
    FROM public.app_settings
    WHERE key = 'GDK_IZINKAN_MINUS'
    LIMIT 1;
    v_allow_minus := lower(COALESCE(v_allow_raw, 'tidak')) IN ('ya', 'true', '1', 'yes');

    SELECT * INTO v_part
    FROM public.master_spareparts
    WHERE id = p_sparepart_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Master sparepart tidak ditemukan.';
    END IF;

    IF (COALESCE(v_part.current_stock, 0) - v_qty) < 0 AND NOT v_allow_minus THEN
      RAISE EXCEPTION 'Stok sparepart "%" tidak mencukupi (tersedia: %, diminta: %).',
        v_part.part_name, COALESCE(v_part.current_stock, 0), v_qty;
    END IF;

    v_new_stock := COALESCE(v_part.current_stock, 0) - v_qty;
    UPDATE public.master_spareparts
    SET current_stock = v_new_stock,
        updated_at = now()
    WHERE id = v_part.id;

    v_mutasi_code := public.fn_next_mov_code();
    INSERT INTO public.sparepart_transactions (
      id_mutasi,
      tanggal_transaksi,
      sparepart_id,
      tx_type,
      qty,
      masuk,
      keluar,
      doc_no,
      ref_id,
      area_mesin,
      oleh_penerima,
      notes,
      created_by
    ) VALUES (
      v_mutasi_code,
      v_today,
      v_part.id,
      'KELUAR',
      v_qty,
      0,
      v_qty,
      v_rh_code,
      v_item.item_code,
      COALESCE(v_area.title, 'LBI') || ' - ' || COALESCE(NULLIF(v_item.room_name, ''), v_item.item_code),
      v_user_name,
      'Penggantian Layout LBI (' || v_item.layer_key || ') titik ' || v_item.item_code ||
        CASE WHEN trim(COALESCE(p_reason, '')) <> '' THEN ' — ' || trim(p_reason) ELSE '' END,
      v_user_id
    )
    RETURNING id INTO v_tx_id;

    v_part_used := jsonb_build_array(
      jsonb_build_object(
        'sparepart_id', v_part.id,
        'part_code', v_part.part_code,
        'part_name', v_part.part_name,
        'qty', v_qty,
        'unit', COALESCE(v_part.unit, 'pcs')
      )
    );
  END IF;

  -- Perbarui kondisi titik & tanggal pasang / tanggal baterai / tanggal thermography
  v_extra := COALESCE(v_item.extra_props, '{}'::jsonb);
  IF p_action_type = 'ganti_baterai' THEN
    v_extra := v_extra || jsonb_build_object('batteryDate', to_char(v_eff_date, 'YYYY-MM-DD'));
  ELSIF v_item.layer_key = 'panel_listrik' AND p_action_type IN ('ganti_komponen', 'reset_jam') THEN
    v_extra := v_extra || jsonb_build_object('lastThermoDate', to_char(v_eff_date, 'YYYY-MM-DD'));
  END IF;

  UPDATE public.lbi_layout_items
  SET
    status = 'normal',
    rusak_pcs = 0,
    installed_at = CASE WHEN p_action_type IN ('ganti_komponen', 'reset_jam') THEN v_eff_date ELSE installed_at END,
    spec_name = COALESCE(NULLIF(trim(COALESCE(p_new_spec_name, '')), ''), spec_name),
    brand = COALESCE(NULLIF(trim(COALESCE(p_new_brand, '')), ''), brand),
    sparepart_id = COALESCE(p_sparepart_id, sparepart_id),
    extra_props = v_extra,
    updated_by = v_user_id,
    updated_at = now()
  WHERE id = v_item.id;

  -- Tentukan shift WIB aktif
  v_shift := CASE
    WHEN EXTRACT(HOUR FROM v_now_wib) >= 7 AND EXTRACT(HOUR FROM v_now_wib) < 15 THEN 1
    WHEN EXTRACT(HOUR FROM v_now_wib) >= 15 AND EXTRACT(HOUR FROM v_now_wib) < 23 THEN 2
    ELSE 3
  END;

  -- Ambil info aset bila titik terhubung ke master_assets (seperti AC Unit / Air Curtain)
  IF v_item.asset_id IS NOT NULL THEN
    SELECT asset_code, asset_name INTO v_asset
    FROM public.master_assets
    WHERE id = v_item.asset_id;
  END IF;

  -- Catat otomatis ke public.activity_logs (FR.PMT.43-00 kompatibel)
  v_ym := to_char(v_today, 'YYYY/MM');
  PERFORM pg_advisory_xact_lock(hashtext('activity_code_' || v_ym));
  SELECT COALESCE(MAX((regexp_match(activity_code, '(\d+)$'))[1]::integer), 0) + 1
  INTO v_act_seq
  FROM public.activity_logs
  WHERE activity_code LIKE 'ACT-' || v_ym || '/%';
  v_act_code := 'ACT-' || v_ym || '/' || lpad(v_act_seq::text, 4, '0');

  PERFORM pg_advisory_xact_lock(hashtext('activity_no_log_gen'));
  SELECT COALESCE(MAX(no_log), 0) + 1 INTO v_next_log FROM public.activity_logs;

  INSERT INTO public.activity_logs (
    no_log,
    activity_code,
    tahun,
    tanggal,
    shift,
    pic,
    pic_names,
    waktu_mulai,
    waktu_akhir,
    started_at,
    finished_at,
    durasi_menit,
    jenis_pekerjaan,
    gedung,
    bagian,
    bagian_dept,
    lokasi,
    room_name,
    asset_id,
    is_non_machine,
    id_mesin,
    nama_mesin,
    kategori_ampoe,
    activity_types,
    planning_text,
    issue_text,
    detail_text,
    problems,
    do_action,
    part_used,
    status,
    completion_status,
    approval_status,
    created_by,
    created_by_name
  ) VALUES (
    v_next_log,
    v_act_code,
    EXTRACT(YEAR FROM v_today)::integer,
    v_today,
    v_shift,
    jsonb_build_array(jsonb_build_object('id', v_user_id, 'nama', v_user_name)),
    v_user_name,
    v_now_wib::time,
    v_now_wib::time,
    now(),
    now(),
    15,
    'Perbaikan',
    COALESCE(v_area.gedung, 'LBI 1'),
    'Facility',
    'Facility',
    COALESCE(v_area.title, 'LBI 1'),
    COALESCE(v_item.room_name, ''),
    v_item.asset_id,
    (v_item.asset_id IS NULL),
    COALESCE(v_asset.asset_code, v_item.item_code),
    COALESCE(v_asset.asset_name, 'Layout LBI: ' || v_item.item_code || ' (' || v_item.layer_key || ')'),
    'E',
    jsonb_build_array('Perbaikan'),
    'Penggantian / perbaikan titik Layout LBI ' || v_item.item_code || ' (' || COALESCE(v_area.title, '') || ')',
    COALESCE(NULLIF(trim(COALESCE(p_reason, '')), ''), 'Penggantian komponen ' || v_item.item_code),
    'Aksi: ' || p_action_type || ' pada titik ' || v_item.item_code ||
      ' di ruang ' || COALESCE(NULLIF(v_item.room_name, ''), '-') ||
      CASE WHEN trim(COALESCE(p_notes, '')) <> '' THEN '. Catatan: ' || trim(p_notes) ELSE '' END ||
      ' [' || v_rh_code || ']',
    COALESCE(NULLIF(trim(COALESCE(p_reason, '')), ''), 'Penggantian komponen Layout LBI ' || v_item.item_code),
    'Tindakan ' || p_action_type || ' selesai (' || v_rh_code || ')',
    v_part_used,
    'Selesai',
    'Final',
    'TTD Teknisi',
    v_user_id,
    v_user_name
  )
  RETURNING id INTO v_act_id;

  -- Simpan riwayat penggantian komponen
  INSERT INTO public.lbi_replacement_history (
    replacement_code,
    layout_item_id,
    area_id,
    layer_key,
    item_code,
    room_name,
    replaced_at,
    action_type,
    reason,
    sparepart_id,
    sparepart_code,
    sparepart_name,
    qty_used,
    previous_installed_at,
    previous_hours,
    activity_log_id,
    activity_code,
    sparepart_tx_id,
    mutasi_code,
    performed_by,
    performed_by_name,
    notes
  ) VALUES (
    v_rh_code,
    v_item.id,
    v_item.area_id,
    v_item.layer_key,
    v_item.item_code,
    v_item.room_name,
    now(),
    p_action_type,
    trim(COALESCE(p_reason, '')),
    CASE WHEN v_tx_id IS NOT NULL THEN v_part.id ELSE p_sparepart_id END,
    CASE WHEN v_tx_id IS NOT NULL THEN COALESCE(v_part.part_code, '') ELSE '' END,
    CASE WHEN v_tx_id IS NOT NULL THEN COALESCE(v_part.part_name, '') ELSE '' END,
    CASE WHEN v_tx_id IS NOT NULL THEN v_qty ELSE 0 END,
    v_item.installed_at,
    v_prev_hours,
    v_act_id,
    v_act_code,
    v_tx_id,
    v_mutasi_code,
    v_user_id,
    v_user_name,
    trim(COALESCE(p_notes, ''))
  )
  RETURNING id INTO v_replacement_id;

  RETURN jsonb_build_object(
    'replacement_id', v_replacement_id,
    'replacement_code', v_rh_code,
    'activity_id', v_act_id,
    'activity_code', v_act_code,
    'mutasi_code', v_mutasi_code,
    'new_stock', v_new_stock
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 11. RPC Atomik: Submit Laporan Inspeksi Lapangan (`MON-LMP-xxxx`)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_lbi_submit_inspection(
  p_area_id uuid,
  p_layer_key text,
  p_shift integer DEFAULT 1,
  p_notes text DEFAULT '',
  p_items jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_user_name text;
  v_area record;
  v_report_id uuid;
  v_report_code text;
  v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_elem jsonb;
  v_item_id uuid;
  v_item_row record;
  v_cond text;
  v_checked boolean;
  v_note text;
  v_check_data jsonb;
  v_wear numeric;
  v_total integer := 0;
  v_normal integer := 0;
  v_warning integer := 0;
  v_broken integer := 0;
  v_extra jsonb;
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya role operasional MTC yang dapat menyimpan hasil inspeksi Layout LBI.';
  END IF;

  IF p_layer_key NOT IN ('penerangan', 'emg_lamp', 'cctv', 'panel_listrik', 'ac_unit', 'air_curtain', 'all') THEN
    RAISE EXCEPTION 'Layer inspeksi tidak valid: %', p_layer_key;
  END IF;

  IF jsonb_typeof(COALESCE(p_items, '[]'::jsonb)) <> 'array' OR jsonb_array_length(COALESCE(p_items, '[]'::jsonb)) = 0 THEN
    RAISE EXCEPTION 'Daftar titik inspeksi tidak boleh kosong.';
  END IF;

  SELECT * INTO v_area FROM public.lbi_areas WHERE id = p_area_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Area Layout LBI tidak ditemukan.';
  END IF;

  v_user_id := public.get_current_app_user_id();
  SELECT COALESCE(full_name, username, 'Petugas MTC')
  INTO v_user_name
  FROM public.users
  WHERE id = v_user_id;
  v_user_name := COALESCE(v_user_name, 'Petugas MTC');

  v_report_code := public.fn_next_lbi_inspection_code();

  INSERT INTO public.lbi_inspection_reports (
    report_code,
    area_id,
    layer_key,
    inspection_date,
    shift,
    inspector_id,
    inspector_name,
    notes,
    status
  ) VALUES (
    v_report_code,
    p_area_id,
    p_layer_key,
    v_today,
    LEAST(3, GREATEST(1, COALESCE(p_shift, 1))),
    v_user_id,
    v_user_name,
    trim(COALESCE(p_notes, '')),
    'Selesai'
  )
  RETURNING id INTO v_report_id;

  FOR v_elem IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_item_id := NULLIF(v_elem ->> 'layout_item_id', '')::uuid;
    v_cond := COALESCE(NULLIF(v_elem ->> 'condition_status', ''), 'normal');
    IF v_cond NOT IN ('normal', 'warning', 'broken', 'off') THEN
      v_cond := 'normal';
    END IF;
    v_checked := COALESCE((v_elem ->> 'checked')::boolean, true);
    v_note := trim(COALESCE(v_elem ->> 'note', ''));
    v_check_data := COALESCE(v_elem -> 'checklist_data', '{}'::jsonb);
    v_wear := COALESCE(NULLIF(v_elem ->> 'wear_pct', '')::numeric, 0);

    IF v_item_id IS NOT NULL THEN
      SELECT * INTO v_item_row
      FROM public.lbi_layout_items
      WHERE id = v_item_id AND area_id = p_area_id
      FOR UPDATE;

      IF FOUND THEN
        v_total := v_total + 1;
        IF v_cond = 'broken' THEN
          v_broken := v_broken + 1;
        ELSIF v_cond = 'warning' THEN
          v_warning := v_warning + 1;
        ELSE
          v_normal := v_normal + 1;
        END IF;

        INSERT INTO public.lbi_inspection_items (
          report_id,
          layout_item_id,
          item_code,
          room_name,
          condition_status,
          checked,
          checklist_data,
          wear_pct,
          note
        ) VALUES (
          v_report_id,
          v_item_row.id,
          v_item_row.item_code,
          v_item_row.room_name,
          v_cond,
          v_checked,
          v_check_data,
          v_wear,
          v_note
        );

        -- Sinkronkan status terkini & parameter ukur (bila dicek) ke titik denah
        IF v_checked THEN
          v_extra := COALESCE(v_item_row.extra_props, '{}'::jsonb);
          IF v_check_data ? 'lastTestMinutes' THEN
            v_extra := v_extra || jsonb_build_object('lastTestMinutes', v_check_data -> 'lastTestMinutes');
          END IF;
          IF v_check_data ? 'loadA' THEN
            v_extra := v_extra || jsonb_build_object('loadA', v_check_data -> 'loadA');
          END IF;
          IF v_check_data ? 'maxTempC' THEN
            v_extra := v_extra || jsonb_build_object(
              'maxTempC', v_check_data -> 'maxTempC',
              'lastThermoDate', to_char(v_today, 'YYYY-MM-DD')
            );
          END IF;

          UPDATE public.lbi_layout_items
          SET
            status = v_cond,
            extra_props = v_extra,
            updated_by = v_user_id,
            updated_at = now()
          WHERE id = v_item_row.id;
        END IF;
      END IF;
    END IF;
  END LOOP;

  UPDATE public.lbi_inspection_reports
  SET
    total_items = v_total,
    normal_count = v_normal,
    warning_count = v_warning,
    broken_count = v_broken,
    updated_at = now()
  WHERE id = v_report_id;

  -- Kirim notifikasi kritis bila ditemukan titik rusak
  IF v_broken > 0 THEN
    INSERT INTO public.notifications (
      target_audience,
      judul,
      pesan,
      tautan_modul,
      ref_id,
      tipe,
      created_by
    ) VALUES (
      '["super_admin","admin","teknisi"]'::jsonb,
      'Temuan Rusak Inspeksi Layout LBI (' || v_area.title || ')',
      v_report_code || ': ditemukan ' || v_broken || ' titik RUSAK dan ' || v_warning ||
        ' titik WASPADA pada layer ' || p_layer_key || ' (Petugas: ' || v_user_name || ').',
      'lbi_monitoring',
      v_report_code,
      'kritis',
      v_user_id
    );
  END IF;

  RETURN jsonb_build_object(
    'report_id', v_report_id,
    'report_code', v_report_code,
    'total_items', v_total,
    'normal_count', v_normal,
    'warning_count', v_warning,
    'broken_count', v_broken
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 12. RPC Atomik Web-CAD: Simpan Batch Geometri & Label Ruang (Admin / Super Admin)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_lbi_save_cad_batch(
  p_area_id uuid,
  p_shapes jsonb,
  p_rooms jsonb,
  p_typography jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_area record;
  v_shape jsonb;
  v_room jsonb;
  v_idx integer := 0;
  v_shape_count integer := 0;
  v_room_count integer := 0;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin dan Super Admin yang dapat menyimpan geometri Web-CAD.';
  END IF;

  SELECT * INTO v_area FROM public.lbi_areas WHERE id = p_area_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Area Layout LBI tidak ditemukan.';
  END IF;

  v_user_id := public.get_current_app_user_id();

  -- Ganti seluruh partisi CAD untuk area ini secara atomik
  IF p_shapes IS NOT NULL AND jsonb_typeof(p_shapes) = 'array' THEN
    DELETE FROM public.lbi_cad_shapes WHERE area_id = p_area_id;
    v_idx := 0;
    FOR v_shape IN SELECT * FROM jsonb_array_elements(p_shapes)
    LOOP
      v_idx := v_idx + 1;
      INSERT INTO public.lbi_cad_shapes (
        area_id,
        shape_code,
        shape_type,
        x, y, w, h,
        x1, y1, x2, y2,
        size, rotation, flip, points,
        stroke, stroke_width, fill, dashed,
        sort_order
      ) VALUES (
        p_area_id,
        COALESCE(NULLIF(trim(v_shape ->> 'shape_code'), ''), 'sh_' || v_idx),
        CASE
          WHEN (v_shape ->> 'shape_type') IN ('rect', 'line', 'door', 'pencil') THEN (v_shape ->> 'shape_type')
          ELSE 'rect'
        END,
        COALESCE((v_shape ->> 'x')::numeric, 0),
        COALESCE((v_shape ->> 'y')::numeric, 0),
        COALESCE((v_shape ->> 'w')::numeric, 0),
        COALESCE((v_shape ->> 'h')::numeric, 0),
        COALESCE((v_shape ->> 'x1')::numeric, 0),
        COALESCE((v_shape ->> 'y1')::numeric, 0),
        COALESCE((v_shape ->> 'x2')::numeric, 0),
        COALESCE((v_shape ->> 'y2')::numeric, 0),
        COALESCE((v_shape ->> 'size')::numeric, 24),
        COALESCE((v_shape ->> 'rotation')::numeric, 0),
        COALESCE((v_shape ->> 'flip')::boolean, false),
        COALESCE(v_shape -> 'points', '[]'::jsonb),
        COALESCE(NULLIF(v_shape ->> 'stroke', ''), '#475569'),
        COALESCE((v_shape ->> 'stroke_width')::numeric, 2),
        COALESCE(NULLIF(v_shape ->> 'fill', ''), 'none'),
        COALESCE((v_shape ->> 'dashed')::boolean, false),
        v_idx
      );
      v_shape_count := v_shape_count + 1;
    END LOOP;
  END IF;

  -- Ganti seluruh label ruangan untuk area ini secara atomik
  IF p_rooms IS NOT NULL AND jsonb_typeof(p_rooms) = 'array' THEN
    DELETE FROM public.lbi_room_labels WHERE area_id = p_area_id;
    v_idx := 0;
    FOR v_room IN SELECT * FROM jsonb_array_elements(p_rooms)
    LOOP
      v_idx := v_idx + 1;
      INSERT INTO public.lbi_room_labels (
        area_id,
        label_code,
        name,
        x_pct,
        y_pct,
        custom_font_size,
        rotation,
        sort_order
      ) VALUES (
        p_area_id,
        COALESCE(NULLIF(trim(v_room ->> 'label_code'), ''), 'rm_' || v_idx),
        COALESCE(NULLIF(trim(v_room ->> 'name'), ''), 'Ruang ' || v_idx),
        LEAST(100, GREATEST(0, COALESCE((v_room ->> 'x_pct')::numeric, 10))),
        LEAST(100, GREATEST(0, COALESCE((v_room ->> 'y_pct')::numeric, 10))),
        LEAST(40, GREATEST(6, COALESCE((v_room ->> 'custom_font_size')::integer, 11))),
        COALESCE((v_room ->> 'rotation')::numeric, 0),
        v_idx
      );
      v_room_count := v_room_count + 1;
    END LOOP;
  END IF;

  UPDATE public.lbi_areas
  SET
    typography = COALESCE(p_typography, typography),
    updated_by = v_user_id,
    updated_at = now()
  WHERE id = p_area_id;

  RETURN jsonb_build_object(
    'area_id', p_area_id,
    'shapes_saved', v_shape_count,
    'rooms_saved', v_room_count
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 13. RPC Atomik Impor JSON Warisan `lbi_layout_lighting_db.json` (Admin / Super Admin)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_lbi_import_legacy_json(
  p_payload jsonb,
  p_replace_existing boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_area_key text;
  v_area_obj jsonb;
  v_area_id uuid;
  v_shape jsonb;
  v_room jsonb;
  v_spec jsonb;
  v_layer_key text;
  v_layer_obj jsonb;
  v_item jsonb;
  v_idx integer;
  v_shapes_imported integer := 0;
  v_rooms_imported integer := 0;
  v_specs_imported integer := 0;
  v_items_imported integer := 0;
  v_inst_date date;
  v_extra jsonb;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin dan Super Admin yang dapat mengimpor JSON Layout LBI.';
  END IF;

  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'Payload JSON tidak valid.';
  END IF;

  v_user_id := public.get_current_app_user_id();

  -- 1. Impor Master Specs (masterLamps)
  IF p_payload ? 'masterLamps' AND jsonb_typeof(p_payload -> 'masterLamps') = 'array' THEN
    FOR v_spec IN SELECT * FROM jsonb_array_elements(p_payload -> 'masterLamps')
    LOOP
      INSERT INTO public.lbi_master_specs (
        spec_code, layer_key, name, item_type, brand, watt, target_hours, kode_part
      ) VALUES (
        COALESCE(NULLIF(trim(v_spec ->> 'id'), ''), 'spec_' || substr(md5(v_spec::text), 1, 8)),
        'penerangan',
        COALESCE(NULLIF(trim(v_spec ->> 'name'), ''), 'Lampu'),
        COALESCE(NULLIF(trim(v_spec ->> 'type'), ''), 'tl_h'),
        COALESCE(v_spec ->> 'brand', ''),
        COALESCE(v_spec ->> 'watt', ''),
        GREATEST(0, COALESCE(NULLIF(trim(COALESCE(v_spec ->> 'targetHours', '')), '')::numeric, 12000)),
        COALESCE(v_spec ->> 'kodePart', '')
      )
      ON CONFLICT (spec_code) DO UPDATE SET
        name = EXCLUDED.name,
        item_type = EXCLUDED.item_type,
        brand = EXCLUDED.brand,
        watt = EXCLUDED.watt,
        target_hours = EXCLUDED.target_hours,
        kode_part = EXCLUDED.kode_part,
        updated_at = now();
      v_specs_imported := v_specs_imported + 1;
    END LOOP;
  END IF;

  -- 2. Impor Area Shapes & Rooms
  IF p_payload ? 'areas' AND jsonb_typeof(p_payload -> 'areas') = 'object' THEN
    FOR v_area_key, v_area_obj IN SELECT key, value FROM jsonb_each(p_payload -> 'areas')
    LOOP
      IF v_area_key NOT IN ('lbi1', 'lbi2_mandu', 'lbi2_seaweed') THEN
        CONTINUE;
      END IF;

      SELECT id INTO v_area_id FROM public.lbi_areas WHERE area_key = v_area_key FOR UPDATE;
      IF NOT FOUND THEN
        CONTINUE;
      END IF;

      UPDATE public.lbi_areas
      SET
        title = COALESCE(NULLIF(trim(v_area_obj ->> 'title'), ''), title),
        typography = COALESCE(p_payload -> 'typo', typography),
        monitor_config = COALESCE(p_payload -> 'monitorCfg', monitor_config),
        updated_by = v_user_id,
        updated_at = now()
      WHERE id = v_area_id;

      IF p_replace_existing THEN
        DELETE FROM public.lbi_cad_shapes WHERE area_id = v_area_id;
        DELETE FROM public.lbi_room_labels WHERE area_id = v_area_id;
      END IF;

      IF v_area_obj ? 'shapes' AND jsonb_typeof(v_area_obj -> 'shapes') = 'array' THEN
        v_idx := 0;
        FOR v_shape IN SELECT * FROM jsonb_array_elements(v_area_obj -> 'shapes')
        LOOP
          v_idx := v_idx + 1;
          INSERT INTO public.lbi_cad_shapes (
            area_id, shape_code, shape_type,
            x, y, w, h, x1, y1, x2, y2, size, rotation, flip, points,
            stroke, stroke_width, fill, dashed, sort_order
          ) VALUES (
            v_area_id,
            COALESCE(NULLIF(trim(v_shape ->> 'id'), ''), v_area_key || '_sh_' || v_idx),
            CASE
              WHEN (v_shape ->> 'type') IN ('rect', 'line', 'door', 'pencil') THEN (v_shape ->> 'type')
              ELSE 'rect'
            END,
            COALESCE(NULLIF(trim(COALESCE(v_shape ->> 'x', '')), '')::numeric, 0),
            COALESCE(NULLIF(trim(COALESCE(v_shape ->> 'y', '')), '')::numeric, 0),
            COALESCE(NULLIF(trim(COALESCE(v_shape ->> 'w', '')), '')::numeric, 0),
            COALESCE(NULLIF(trim(COALESCE(v_shape ->> 'h', '')), '')::numeric, 0),
            COALESCE(NULLIF(trim(COALESCE(v_shape ->> 'x1', '')), '')::numeric, 0),
            COALESCE(NULLIF(trim(COALESCE(v_shape ->> 'y1', '')), '')::numeric, 0),
            COALESCE(NULLIF(trim(COALESCE(v_shape ->> 'x2', '')), '')::numeric, 0),
            COALESCE(NULLIF(trim(COALESCE(v_shape ->> 'y2', '')), '')::numeric, 0),
            COALESCE(NULLIF(trim(COALESCE(v_shape ->> 'size', '')), '')::numeric, 24),
            COALESCE(NULLIF(trim(COALESCE(v_shape ->> 'rotation', '')), '')::numeric, 0),
            COALESCE((v_shape ->> 'flip')::boolean, false),
            COALESCE(v_shape -> 'points', '[]'::jsonb),
            COALESCE(NULLIF(v_shape ->> 'stroke', ''), '#475569'),
            COALESCE(NULLIF(trim(COALESCE(v_shape ->> 'strokeWidth', '')), '')::numeric, 2),
            COALESCE(NULLIF(v_shape ->> 'fill', ''), 'none'),
            COALESCE((v_shape ->> 'dashed')::boolean, false),
            v_idx
          )
          ON CONFLICT (area_id, shape_code) DO UPDATE SET
            shape_type = EXCLUDED.shape_type,
            x = EXCLUDED.x, y = EXCLUDED.y, w = EXCLUDED.w, h = EXCLUDED.h,
            x1 = EXCLUDED.x1, y1 = EXCLUDED.y1, x2 = EXCLUDED.x2, y2 = EXCLUDED.y2,
            size = EXCLUDED.size, rotation = EXCLUDED.rotation, flip = EXCLUDED.flip, points = EXCLUDED.points,
            stroke = EXCLUDED.stroke, stroke_width = EXCLUDED.stroke_width,
            fill = EXCLUDED.fill, dashed = EXCLUDED.dashed, sort_order = EXCLUDED.sort_order,
            updated_at = now();
          v_shapes_imported := v_shapes_imported + 1;
        END LOOP;
      END IF;

      IF v_area_obj ? 'rooms' AND jsonb_typeof(v_area_obj -> 'rooms') = 'array' THEN
        v_idx := 0;
        FOR v_room IN SELECT * FROM jsonb_array_elements(v_area_obj -> 'rooms')
        LOOP
          v_idx := v_idx + 1;
          INSERT INTO public.lbi_room_labels (
            area_id, label_code, name, x_pct, y_pct, custom_font_size, sort_order
          ) VALUES (
            v_area_id,
            COALESCE(NULLIF(trim(v_room ->> 'id'), ''), v_area_key || '_rm_' || v_idx),
            COALESCE(NULLIF(trim(v_room ->> 'name'), ''), 'Ruang ' || v_idx),
            LEAST(100, GREATEST(0, COALESCE(NULLIF(trim(COALESCE(v_room ->> 'x', '')), '')::numeric, 10))),
            LEAST(100, GREATEST(0, COALESCE(NULLIF(trim(COALESCE(v_room ->> 'y', '')), '')::numeric, 10))),
            LEAST(40, GREATEST(6, COALESCE(NULLIF(trim(COALESCE(v_room ->> 'customFontSize', '')), '')::integer, 11))),
            v_idx
          )
          ON CONFLICT (area_id, label_code) DO UPDATE SET
            name = EXCLUDED.name,
            x_pct = EXCLUDED.x_pct,
            y_pct = EXCLUDED.y_pct,
            custom_font_size = EXCLUDED.custom_font_size,
            sort_order = EXCLUDED.sort_order,
            updated_at = now();
          v_rooms_imported := v_rooms_imported + 1;
        END LOOP;
      END IF;
    END LOOP;
  END IF;

  -- 3. Impor Titik 6 Layer
  IF p_payload ? 'layers' AND jsonb_typeof(p_payload -> 'layers') = 'object' THEN
    FOR v_layer_key, v_layer_obj IN SELECT key, value FROM jsonb_each(p_payload -> 'layers')
    LOOP
      IF v_layer_key NOT IN ('penerangan', 'emg_lamp', 'cctv', 'panel_listrik', 'ac_unit', 'air_curtain') THEN
        CONTINUE;
      END IF;
      IF jsonb_typeof(v_layer_obj) <> 'object' THEN
        CONTINUE;
      END IF;

      FOR v_area_key, v_area_obj IN SELECT key, value FROM jsonb_each(v_layer_obj)
      LOOP
        IF v_area_key NOT IN ('lbi1', 'lbi2_mandu', 'lbi2_seaweed') OR jsonb_typeof(v_area_obj) <> 'array' THEN
          CONTINUE;
        END IF;

        SELECT id INTO v_area_id FROM public.lbi_areas WHERE area_key = v_area_key;
        IF NOT FOUND THEN
          CONTINUE;
        END IF;

        IF p_replace_existing THEN
          DELETE FROM public.lbi_layout_items WHERE area_id = v_area_id AND layer_key = v_layer_key;
        END IF;

        v_idx := 0;
        FOR v_item IN SELECT * FROM jsonb_array_elements(v_area_obj)
        LOOP
          v_idx := v_idx + 1;
          v_inst_date := CASE
            WHEN (v_item ->> 'installedAt') ~ '^\d{4}-\d{2}-\d{2}$' THEN (v_item ->> 'installedAt')::date
            ELSE (now() AT TIME ZONE 'Asia/Jakarta')::date
          END;

          v_extra := jsonb_strip_nulls(jsonb_build_object(
            'backupMinutes', v_item -> 'backupMinutes',
            'batteryLifeMonths', v_item -> 'batteryLifeMonths',
            'batteryDate', v_item -> 'batteryDate',
            'lastTestMinutes', v_item -> 'lastTestMinutes',
            'ratingA', v_item -> 'ratingA',
            'loadA', v_item -> 'loadA',
            'voltage', v_item -> 'voltage',
            'thermoIntervalDays', v_item -> 'thermoIntervalDays',
            'nvrChannel', v_item -> 'nvrChannel',
            'kapasitas', v_item -> 'kapasitas',
            'freon', v_item -> 'freon',
            'jadwal_pm', v_item -> 'jadwal_pm'
          ));

          INSERT INTO public.lbi_layout_items (
            area_id, layer_key, item_code, item_type, room_name,
            x_pct, y_pct, rotation, scale, status,
            spec_name, brand, model, watt,
            installed_at, daily_hours, target_hours, pcs, rusak_pcs,
            extra_props, created_by, updated_by
          ) VALUES (
            v_area_id,
            v_layer_key,
            COALESCE(NULLIF(trim(v_item ->> 'id'), ''), upper(v_layer_key) || '_' || v_idx),
            COALESCE(NULLIF(trim(v_item ->> 'type'), ''), 'tl_h'),
            COALESCE(v_item ->> 'room', ''),
            LEAST(100, GREATEST(0, COALESCE(NULLIF(trim(COALESCE(v_item ->> 'x', '')), '')::numeric, 50))),
            LEAST(100, GREATEST(0, COALESCE(NULLIF(trim(COALESCE(v_item ->> 'y', '')), '')::numeric, 50))),
            COALESCE(NULLIF(trim(COALESCE(v_item ->> 'rotation', '')), '')::numeric, 0),
            LEAST(4, GREATEST(0.3, COALESCE(NULLIF(trim(COALESCE(v_item ->> 'scale', '')), '')::numeric, 1))),
            CASE
              WHEN (v_item ->> 'status') IN ('normal', 'warning', 'broken', 'off') THEN (v_item ->> 'status')
              ELSE 'normal'
            END,
            COALESCE(v_item ->> 'spec', ''),
            COALESCE(v_item ->> 'brand', ''),
            COALESCE(v_item ->> 'model', ''),
            COALESCE(v_item ->> 'watt', ''),
            v_inst_date,
            LEAST(24, GREATEST(0, COALESCE(NULLIF(trim(COALESCE(v_item ->> 'dailyHours', '')), '')::numeric, 16))),
            GREATEST(0, COALESCE(NULLIF(trim(COALESCE(v_item ->> 'targetHours', '')), '')::numeric, 12000)),
            GREATEST(1, COALESCE(NULLIF(trim(COALESCE(v_item ->> 'pcs', '')), '')::integer, 1)),
            GREATEST(0, COALESCE(NULLIF(trim(COALESCE(v_item ->> 'rusakPcs', '')), '')::integer, 0)),
            COALESCE(v_extra, '{}'::jsonb),
            v_user_id,
            v_user_id
          )
          ON CONFLICT (area_id, layer_key, item_code) DO UPDATE SET
            item_type = EXCLUDED.item_type,
            room_name = EXCLUDED.room_name,
            x_pct = EXCLUDED.x_pct,
            y_pct = EXCLUDED.y_pct,
            rotation = EXCLUDED.rotation,
            scale = EXCLUDED.scale,
            status = EXCLUDED.status,
            spec_name = EXCLUDED.spec_name,
            brand = EXCLUDED.brand,
            model = EXCLUDED.model,
            watt = EXCLUDED.watt,
            installed_at = EXCLUDED.installed_at,
            daily_hours = EXCLUDED.daily_hours,
            target_hours = EXCLUDED.target_hours,
            pcs = EXCLUDED.pcs,
            rusak_pcs = EXCLUDED.rusak_pcs,
            extra_props = EXCLUDED.extra_props,
            updated_by = v_user_id,
            updated_at = now();

          v_items_imported := v_items_imported + 1;
        END LOOP;
      END LOOP;
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'specs_imported', v_specs_imported,
    'shapes_imported', v_shapes_imported,
    'rooms_imported', v_rooms_imported,
    'items_imported', v_items_imported
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 14. Row Level Security (RLS) Ketat di Seluruh Tabel Fase 5
-- ----------------------------------------------------------------------------
ALTER TABLE public.lbi_areas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lbi_cad_shapes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lbi_room_labels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lbi_master_specs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lbi_layout_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lbi_inspection_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lbi_inspection_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lbi_replacement_history ENABLE ROW LEVEL SECURITY;

-- Kebijakan untuk tabel geometri & master Web-CAD (SELECT authenticated, WRITE admin/super_admin ONLY)
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'lbi_areas',
    'lbi_cad_shapes',
    'lbi_room_labels',
    'lbi_master_specs',
    'lbi_layout_items'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_select_active', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT USING (public.is_authenticated_active())',
      t || '_select_active', t
    );

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_insert_admin', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR INSERT WITH CHECK (public.is_admin_or_super())',
      t || '_insert_admin', t
    );

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_update_admin', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR UPDATE USING (public.is_admin_or_super()) WITH CHECK (public.is_admin_or_super())',
      t || '_update_admin', t
    );

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_delete_admin', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR DELETE USING (public.is_admin_or_super())',
      t || '_delete_admin', t
    );
  END LOOP;
END $$;

-- Kebijakan untuk tabel transaksi operasional (Inspeksi & Riwayat Penggantian)
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'lbi_inspection_reports',
    'lbi_inspection_items',
    'lbi_replacement_history'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_select_active', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT USING (public.is_authenticated_active())',
      t || '_select_active', t
    );

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_insert_ops', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR INSERT WITH CHECK (public.is_operational_role())',
      t || '_insert_ops', t
    );

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_update_ops', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR UPDATE USING (public.is_operational_role()) WITH CHECK (public.is_operational_role())',
      t || '_update_ops', t
    );

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_delete_admin', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR DELETE USING (public.is_admin_or_super())',
      t || '_delete_admin', t
    );
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 15. Trigger Audit Otomatis & Publikasi Realtime
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'lbi_areas',
    'lbi_master_specs',
    'lbi_layout_items',
    'lbi_inspection_reports',
    'lbi_replacement_history'
  ]
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', 'trg_audit_' || t, t);
    EXECUTE format(
      'CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.audit_row_changes()',
      'trg_audit_' || t, t
    );
  END LOOP;
END $$;

-- Publikasi Supabase Realtime (aman bila sudah terdaftar)
DO $$
DECLARE
  t text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH t IN ARRAY ARRAY[
      'lbi_areas',
      'lbi_cad_shapes',
      'lbi_room_labels',
      'lbi_master_specs',
      'lbi_layout_items',
      'lbi_inspection_reports',
      'lbi_replacement_history'
    ]
    LOOP
      BEGIN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
      EXCEPTION WHEN duplicate_object THEN
        NULL;
      END;
    END LOOP;
  END IF;
END $$;

-- Grant akses eksplisit untuk role authenticated
GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.lbi_areas,
  public.lbi_cad_shapes,
  public.lbi_room_labels,
  public.lbi_master_specs,
  public.lbi_layout_items,
  public.lbi_inspection_reports,
  public.lbi_inspection_items,
  public.lbi_replacement_history
TO authenticated;

GRANT SELECT ON public.v_lbi_items_health TO authenticated;
ALTER VIEW public.v_lbi_items_health SET (security_invoker = true);

GRANT EXECUTE ON FUNCTION
  public.fn_next_lbi_inspection_code(),
  public.fn_next_lbi_replacement_code(),
  public.rpc_lbi_replace_component(uuid, text, text, uuid, numeric, text, text, text, date),
  public.rpc_lbi_submit_inspection(uuid, text, integer, text, jsonb),
  public.rpc_lbi_save_cad_batch(uuid, jsonb, jsonb, jsonb),
  public.rpc_lbi_import_legacy_json(jsonb, boolean)
TO authenticated;

COMMIT;
