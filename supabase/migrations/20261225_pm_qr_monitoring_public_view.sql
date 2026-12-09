-- ============================================================================
-- MTCCore LBI — Preventive Maintenance (PM): QR Monitoring + Public Read-Only
-- View (`/q/pm/:qrCode`) tanpa melemahkan RLS tabel internal.
-- Idempoten & aman dijalankan berulang di Supabase.
-- ============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Perluasan tabel public.pm_qr_monitors
ALTER TABLE public.pm_qr_monitors
  ADD COLUMN IF NOT EXISTS periode_type text NOT NULL DEFAULT 'pilih_bulan',
  ADD COLUMN IF NOT EXISTS building_id uuid REFERENCES public.master_buildings(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS room_id uuid REFERENCES public.master_rooms(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS area_label text NOT NULL DEFAULT 'Semua Area / Ruangan',
  ADD COLUMN IF NOT EXISTS created_by_name text NOT NULL DEFAULT '';

-- Izinkan tahun & bulan NULL saat periode_type = 'semua_bulan'
ALTER TABLE public.pm_qr_monitors
  ALTER COLUMN tahun DROP NOT NULL,
  ALTER COLUMN bulan DROP NOT NULL;

DO $$
DECLARE
  c_name text;
BEGIN
  -- Perbarui CHECK constraint bulan agar mengizinkan NULL
  FOR c_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.pm_qr_monitors'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%bulan%'
  LOOP
    EXECUTE format('ALTER TABLE public.pm_qr_monitors DROP CONSTRAINT %I', c_name);
  END LOOP;

  ALTER TABLE public.pm_qr_monitors
    ADD CONSTRAINT pm_qr_monitors_bulan_check
    CHECK (bulan IS NULL OR bulan BETWEEN 1 AND 12);

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.pm_qr_monitors'::regclass
      AND conname = 'pm_qr_monitors_periode_type_check'
  ) THEN
    ALTER TABLE public.pm_qr_monitors
      ADD CONSTRAINT pm_qr_monitors_periode_type_check
      CHECK (periode_type IN ('pilih_bulan', 'semua_bulan'));
  END IF;
END $$;

-- Normalisasi mode legacy ('view' -> 'lengkap')
UPDATE public.pm_qr_monitors
SET mode = 'lengkap'
WHERE mode IS NULL OR mode NOT IN ('lengkap', 'rencana');

ALTER TABLE public.pm_qr_monitors
  ALTER COLUMN mode SET DEFAULT 'lengkap';

CREATE INDEX IF NOT EXISTS idx_pm_qr_monitors_created ON public.pm_qr_monitors (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pm_qr_monitors_kode ON public.pm_qr_monitors (kode);

-- 2. RPC Atomik Simpan (Buat / Ubah) QR Monitoring (Admin & Super Admin)
CREATE OR REPLACE FUNCTION public.rpc_save_pm_qr_monitor(
  p_payload jsonb
)
RETURNS public.pm_qr_monitors
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_actor_id uuid := NULL;
  v_actor_username text := 'admin';
  v_actor_name text := 'Admin';
  v_id uuid;
  v_nama text;
  v_periode_type text;
  v_tahun integer;
  v_bulan integer;
  v_periode text;
  v_lokasi text;
  v_building_id uuid;
  v_room_id uuid;
  v_area_label text;
  v_mode text;
  v_boleh_ganti boolean;
  v_is_active boolean;
  v_kode text;
  v_result public.pm_qr_monitors;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin atau Admin yang dapat membuat atau mengubah QR Monitoring.';
  END IF;

  SELECT id, COALESCE(username, 'admin'), COALESCE(NULLIF(btrim(full_name), ''), username, 'Admin')
  INTO v_actor_id, v_actor_username, v_actor_name
  FROM public.users
  WHERE auth_user_id = auth.uid()
  LIMIT 1;

  v_nama := btrim(COALESCE(p_payload->>'nama', ''));
  IF v_nama = '' THEN
    RAISE EXCEPTION 'Nama QR wajib diisi.';
  END IF;

  v_periode_type := CASE
    WHEN lower(COALESCE(p_payload->>'periode_type', 'pilih_bulan')) = 'semua_bulan' THEN 'semua_bulan'
    ELSE 'pilih_bulan'
  END;

  IF v_periode_type = 'semua_bulan' THEN
    v_tahun := NULL;
    v_bulan := NULL;
    v_periode := 'ALL';
  ELSE
    v_tahun := COALESCE(NULLIF(p_payload->>'tahun', '')::integer, EXTRACT(YEAR FROM (now() AT TIME ZONE 'Asia/Jakarta'))::integer);
    v_bulan := COALESCE(NULLIF(p_payload->>'bulan', '')::integer, EXTRACT(MONTH FROM (now() AT TIME ZONE 'Asia/Jakarta'))::integer);
    IF v_tahun < 2024 OR v_tahun > 2030 THEN
      RAISE EXCEPTION 'Tahun harus berada pada rentang 2024–2030.';
    END IF;
    IF v_bulan < 1 OR v_bulan > 12 THEN
      RAISE EXCEPTION 'Bulan harus berada pada rentang 1–12.';
    END IF;
    v_periode := format('%s-%s', v_tahun, lpad(v_bulan::text, 2, '0'));
  END IF;

  v_lokasi := COALESCE(NULLIF(btrim(p_payload->>'lokasi'), ''), 'Semua Lokasi');
  v_area_label := COALESCE(NULLIF(btrim(p_payload->>'area_label'), ''), 'Semua Area / Ruangan');

  IF NULLIF(btrim(COALESCE(p_payload->>'building_id', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_building_id := (p_payload->>'building_id')::uuid;
  ELSE
    v_building_id := NULL;
  END IF;

  IF NULLIF(btrim(COALESCE(p_payload->>'room_id', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_room_id := (p_payload->>'room_id')::uuid;
  ELSE
    v_room_id := NULL;
  END IF;

  v_mode := CASE
    WHEN lower(COALESCE(p_payload->>'mode', 'lengkap')) = 'rencana' THEN 'rencana'
    ELSE 'lengkap'
  END;

  v_boleh_ganti := COALESCE(NULLIF(btrim(COALESCE(p_payload->>'boleh_ganti_mode', '')), '')::boolean, false);
  v_is_active := COALESCE(NULLIF(btrim(COALESCE(p_payload->>'is_active', '')), '')::boolean, true);

  IF NULLIF(btrim(COALESCE(p_payload->>'id', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_id := (p_payload->>'id')::uuid;

    UPDATE public.pm_qr_monitors
    SET
      nama = v_nama,
      periode_type = v_periode_type,
      periode = v_periode,
      tahun = v_tahun,
      bulan = v_bulan,
      lokasi = v_lokasi,
      building_id = v_building_id,
      room_id = v_room_id,
      area_label = v_area_label,
      mode = v_mode,
      boleh_ganti_mode = v_boleh_ganti,
      is_active = v_is_active,
      updated_at = now()
    WHERE id = v_id
    RETURNING * INTO v_result;

    IF v_result.id IS NULL THEN
      RAISE EXCEPTION 'Data QR Monitoring tidak ditemukan.';
    END IF;

    INSERT INTO public.audit_logs (user_id, username, aksi, modul, table_name, record_id, detail)
    VALUES (
      v_actor_id,
      COALESCE(v_actor_username, 'admin'),
      'UPDATE_PM_QR_MONITOR',
      'PM',
      'pm_qr_monitors',
      v_result.id::text,
      format('Mengubah QR Monitoring "%s" (%s)', v_result.nama, v_result.kode)
    );
  ELSE
    -- Generate token unik acak 10 hex karakter berprefix PMQ-
    LOOP
      v_kode := 'PMQ-' || upper(encode(extensions.gen_random_bytes(5), 'hex'));
      EXIT WHEN NOT EXISTS (SELECT 1 FROM public.pm_qr_monitors WHERE kode = v_kode);
    END LOOP;

    INSERT INTO public.pm_qr_monitors (
      kode,
      nama,
      periode_type,
      periode,
      tahun,
      bulan,
      lokasi,
      building_id,
      room_id,
      area_label,
      mode,
      boleh_ganti_mode,
      is_active,
      created_by,
      created_by_name
    ) VALUES (
      v_kode,
      v_nama,
      v_periode_type,
      v_periode,
      v_tahun,
      v_bulan,
      v_lokasi,
      v_building_id,
      v_room_id,
      v_area_label,
      v_mode,
      v_boleh_ganti,
      v_is_active,
      v_actor_id,
      COALESCE(v_actor_name, v_actor_username, 'Admin')
    )
    RETURNING * INTO v_result;

    INSERT INTO public.audit_logs (user_id, username, aksi, modul, table_name, record_id, detail)
    VALUES (
      v_actor_id,
      COALESCE(v_actor_username, 'admin'),
      'CREATE_PM_QR_MONITOR',
      'PM',
      'pm_qr_monitors',
      v_result.id::text,
      format('Membuat QR Monitoring "%s" (%s)', v_result.nama, v_result.kode)
    );
  END IF;

  RETURN v_result;
END $$;

REVOKE ALL ON FUNCTION public.rpc_save_pm_qr_monitor(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_save_pm_qr_monitor(jsonb) TO authenticated;

-- 3. RPC Atomik Ganti Kode Token QR (Invalidasi Link Lama)
CREATE OR REPLACE FUNCTION public.rpc_regenerate_pm_qr_code(
  p_id uuid
)
RETURNS public.pm_qr_monitors
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_actor_id uuid := NULL;
  v_actor_username text := 'admin';
  v_old_kode text;
  v_new_kode text;
  v_result public.pm_qr_monitors;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin atau Admin yang dapat mengganti kode QR.';
  END IF;

  SELECT id, COALESCE(username, 'admin')
  INTO v_actor_id, v_actor_username
  FROM public.users
  WHERE auth_user_id = auth.uid()
  LIMIT 1;

  SELECT kode INTO v_old_kode
  FROM public.pm_qr_monitors
  WHERE id = p_id
  FOR UPDATE;

  IF v_old_kode IS NULL THEN
    RAISE EXCEPTION 'Data QR Monitoring tidak ditemukan.';
  END IF;

  LOOP
    v_new_kode := 'PMQ-' || upper(encode(extensions.gen_random_bytes(5), 'hex'));
    EXIT WHEN v_new_kode <> v_old_kode
      AND NOT EXISTS (SELECT 1 FROM public.pm_qr_monitors WHERE kode = v_new_kode);
  END LOOP;

  UPDATE public.pm_qr_monitors
  SET
    kode = v_new_kode,
    updated_at = now()
  WHERE id = p_id
  RETURNING * INTO v_result;

  INSERT INTO public.audit_logs (user_id, username, aksi, modul, table_name, record_id, detail)
  VALUES (
    v_actor_id,
    COALESCE(v_actor_username, 'admin'),
    'REGENERATE_PM_QR_CODE',
    'PM',
    'pm_qr_monitors',
    v_result.id::text,
    format('Ganti kode QR "%s": %s -> %s', v_result.nama, v_old_kode, v_new_kode)
  );

  RETURN v_result;
END $$;

REVOKE ALL ON FUNCTION public.rpc_regenerate_pm_qr_code(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_regenerate_pm_qr_code(uuid) TO authenticated;

-- 4. RPC Publik Read-Only untuk Halaman `/q/pm/:qrCode` (Tanpa Login / Anon)
--    Menjaga RLS tabel internal tetap ketat (hanya mengembalikan data jadwal minimal tanpa PII).
CREATE OR REPLACE FUNCTION public.rpc_get_public_pm_qr_schedule(
  p_kode text,
  p_year integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
    m.id,
    m.kode,
    m.nama,
    m.periode_type,
    m.periode,
    m.tahun,
    m.bulan,
    m.lokasi,
    m.building_id,
    m.room_id,
    m.area_label,
    m.mode,
    m.boleh_ganti_mode,
    m.is_active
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

  -- Ambil daftar aset aktif sesuai filter Gedung & Ruangan pada QR
  WITH scoped_assets AS (
    SELECT
      a.id,
      a.asset_code,
      a.asset_name,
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
      COALESCE(r.building_code, '') AS joined_room_bldg
    FROM public.master_assets a
    LEFT JOIN public.master_rooms r ON r.id = a.room_id
    WHERE COALESCE(a.status, 'Operasional') <> 'Disposed'
      AND (
        (
          v_monitor.building_id IS NULL
          AND lower(COALESCE(v_monitor.lokasi, 'semua lokasi')) LIKE 'semua lokasi%'
        )
        OR (
          v_bldg_id IS NOT NULL AND (
            lower(COALESCE(a.gedung_area, '')) = lower(COALESCE(v_bldg_name, ''))
            OR (r.parent_building_id IS NOT NULL AND r.parent_building_id = v_bldg_id)
            OR (
              lower(COALESCE(v_bldg_name, '')) = lower(COALESCE(v_bldg_group, ''))
              AND (
                lower(COALESCE(a.facility, '')) = lower(COALESCE(v_bldg_group, ''))
                OR lower(COALESCE(a.lokasi, '')) LIKE '%' || lower(COALESCE(v_bldg_group, '')) || '%'
              )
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
          v_room_id IS NOT NULL AND (
            lower(COALESCE(a.room_code, '')) = lower(COALESCE(v_room_code, ''))
            OR lower(COALESCE(a.area_proses, '')) = lower(COALESCE(v_room_name, ''))
            OR lower(COALESCE(a.area_zone, '')) = lower(COALESCE(v_room_name, ''))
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
          AND EXISTS (
            SELECT 1 FROM scoped_assets sa
            WHERE p.asset_id = sa.id
               OR (lower(p.lokasi) = lower(sa.lokasi) AND lower(p.mesin) = lower(sa.asset_name))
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
               OR (lower(h.lokasi) = lower(sa.lokasi) AND lower(h.mesin) = lower(sa.asset_name))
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
            WHERE lower(rv.lokasi) = lower(sa.lokasi) AND lower(rv.mesin) = lower(sa.asset_name)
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
END $$;

REVOKE ALL ON FUNCTION public.rpc_get_public_pm_qr_schedule(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_get_public_pm_qr_schedule(text, integer) TO anon, authenticated;

COMMIT;
