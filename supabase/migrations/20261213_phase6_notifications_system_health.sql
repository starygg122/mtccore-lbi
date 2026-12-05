-- ============================================================================
-- MTCCore LBI — FASE 6: Pusat Notifikasi Real-Time, Sistem Administrasi,
-- Audit Log Archive (> 365 hari), Backup/Restore PRE_RESTORE, & Kesehatan Data
-- Idempoten & aman dijalankan berulang di Supabase SQL Editor.
-- ============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Penguatan Tabel `public.notifications`, Indeks & RLS Berbasis Audience
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text,
  target_audience jsonb NOT NULL DEFAULT '["super_admin","admin","teknisi"]'::jsonb,
  judul text NOT NULL,
  pesan text NOT NULL,
  tautan_modul text NOT NULL DEFAULT 'dashboard',
  ref_id text NOT NULL DEFAULT '',
  tipe text NOT NULL DEFAULT 'info' CHECK (tipe IN ('info', 'waspada', 'kritis', 'sukses')),
  read_by jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notifications_created_at
  ON public.notifications (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_tautan_modul
  ON public.notifications (tautan_modul);
CREATE INDEX IF NOT EXISTS idx_notifications_tipe_created
  ON public.notifications (tipe, created_at DESC);

-- Helper: Cek apakah user aktif berhak melihat notifikasi berdasarkan target_audience
CREATE OR REPLACE FUNCTION public.can_view_notification(p_audience jsonb)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    public.is_authenticated_active()
    AND (
      public.is_super_admin()
      OR p_audience IS NULL
      OR jsonb_typeof(p_audience) <> 'array'
      OR jsonb_array_length(p_audience) = 0
      OR p_audience ? 'all'
      OR p_audience ? COALESCE(public.current_app_user_role(), '')
      OR EXISTS (
        SELECT 1
        FROM public.users u
        WHERE u.auth_user_id = auth.uid()
          AND u.is_active = true
          AND (p_audience ? u.id::text OR p_audience ? u.username)
      )
    );
$$;

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "notifications_select_auth" ON public.notifications;
DROP POLICY IF EXISTS "notifications_insert_ops" ON public.notifications;
DROP POLICY IF EXISTS "notifications_update_admin" ON public.notifications;
DROP POLICY IF EXISTS "notifications_delete_admin" ON public.notifications;

CREATE POLICY "notifications_select_auth"
  ON public.notifications FOR SELECT TO authenticated
  USING (public.can_view_notification(target_audience));

CREATE POLICY "notifications_insert_ops"
  ON public.notifications FOR INSERT TO authenticated
  WITH CHECK (public.is_operational_role());

CREATE POLICY "notifications_update_admin"
  ON public.notifications FOR UPDATE TO authenticated
  USING (public.is_admin_or_super())
  WITH CHECK (public.is_admin_or_super());

CREATE POLICY "notifications_delete_admin"
  ON public.notifications FOR DELETE TO authenticated
  USING (public.is_admin_or_super());

-- ----------------------------------------------------------------------------
-- 2. Perluasan Namespace `app_settings` & Seed Default Notifikasi + Sistem + Roles
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  c_name text;
BEGIN
  FOR c_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.app_settings'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%namespace%'
  LOOP
    EXECUTE format('ALTER TABLE public.app_settings DROP CONSTRAINT %I', c_name);
  END LOOP;

  ALTER TABLE public.app_settings
    ADD CONSTRAINT app_settings_namespace_check
    CHECK (namespace IN ('core', 'fitur', 'pm', 'wo', 'suhu', 'gudangku', 'notifikasi', 'sistem'));
EXCEPTION
  WHEN undefined_table THEN NULL;
END $$;

INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES
  (
    'notif.routing',
    'notifikasi',
    '{
      "wo_new": ["super_admin", "admin", "koordinator"],
      "wo_assigned": ["teknisi", "admin", "super_admin"],
      "qr_issue_report": ["super_admin", "admin", "teknisi", "koordinator"],
      "suhu_alarm": ["super_admin", "admin", "teknisi", "head_dept"],
      "pm_ng_finding": ["super_admin", "admin", "teknisi"],
      "gudang_pr_po_ro": ["super_admin", "admin", "admin_wh"],
      "activity_handover": ["super_admin", "admin", "koordinator", "teknisi"],
      "lbi_broken_item": ["super_admin", "admin", "teknisi"]
    }'::jsonb,
    'Daftar role penerima notifikasi default per kejadian lintas modul MTC.'
  ),
  (
    'sys.company_name',
    'sistem',
    '"PT Laukita Bersama Indonesia"'::jsonb,
    'Nama resmi perusahaan pada kop dokumen & header aplikasi.'
  ),
  (
    'sys.plant_locations',
    'sistem',
    '["LBI 1", "LBI 2 - Mandu", "LBI 2 - Seaweed"]'::jsonb,
    'Daftar area pabrik aktif PT Laukita Bersama Indonesia.'
  ),
  (
    'sys.audit_retention_days',
    'sistem',
    '365'::jsonb,
    'Batas hari retensi Audit Log aktif sebelum dipindahkan ke tabel arsip.'
  ),
  (
    'sys.max_open_tabs',
    'sistem',
    '10'::jsonb,
    'Batas maksimal tab Keep-Alive terbuka bersamaan pada workspace.'
  ),
  (
    'sys.require_pre_restore_backup',
    'sistem',
    'true'::jsonb,
    'Wajib membuat snapshot PRE_RESTORE sebelum mengeksekusi pemulihan data.'
  )
ON CONFLICT (key) DO NOTHING;

-- Seed default app_roles (Matriks Hak Akses L-T-E-H)
INSERT INTO public.app_roles (role_key, nama_role, deskripsi, default_menu_access)
VALUES
  ('super_admin', 'Super Admin', 'Pemilik sistem penuh (dikecualikan dari daftar teknisi lapangan)', '{"dashboard":"LTEH","wo_list":"LTEH","act_logbook":"LTEH","pm_schedule":"LTEH","suhu_input":"LTEH","lbi_layout":"LTEH","lbi_cad":"LTEH","gdk_summary":"LTEH","gdk_purchasing":"LTEH","gdk_stock":"LTEH","master_asset":"LTEH","notif_center":"LTEH","sys_users":"LTEH","sys_settings":"LTEH","sys_audit":"LTEH","sys_backup":"LTEH","sys_health":"LTEH"}'::jsonb),
  ('admin', 'Admin MTC', 'Koordinasi operasional MTC, approval WO/PM/Gudangku & Web-CAD', '{"dashboard":"L","wo_list":"LTEH","act_logbook":"LTEH","pm_schedule":"LTEH","suhu_input":"LTE","lbi_layout":"LTE","lbi_cad":"LTEH","gdk_summary":"L","gdk_purchasing":"LTEH","gdk_stock":"LTEH","master_asset":"LTEH","notif_center":"LTE","sys_audit":"L","sys_health":"LTE"}'::jsonb),
  ('teknisi', 'Teknisi Lapangan', 'Eksekusi WO, Activity FR.PMT.43-00, PM, Suhu & Inspeksi Layout', '{"dashboard":"L","wo_list":"LTE","act_logbook":"LTE","pm_schedule":"LTE","suhu_input":"LT","lbi_layout":"LT","gdk_request":"LT","tool_loans":"LT","notif_center":"L"}'::jsonb),
  ('operator', 'Operator', 'Input pelaporan masalah & inspeksi operasional dasar', '{"dashboard":"L","wo_list":"LT","act_logbook":"LT","suhu_input":"LT","lbi_layout":"L","notif_center":"L"}'::jsonb),
  ('koordinator', 'Koordinator MTC', 'Verifikasi Activity FR.PMT.43-00 (Facility/Machine) & pemantauan WO', '{"dashboard":"L","wo_list":"LTE","act_logbook":"LTE","pm_schedule":"LTE","outstanding_activity":"LTE","suhu_history":"L","lbi_layout":"L","notif_center":"L"}'::jsonb),
  ('head_dept', 'Head Dept', 'Approval mengetahui Activity FR.PMT.43-00 & review KPI departemen', '{"dashboard":"L","wo_list":"L","act_logbook":"LE","pm_schedule":"L","gdk_summary":"L","notif_center":"L"}'::jsonb),
  ('plant_manager', 'Plant Manager', 'Approval akhir Plant Manager & tinjauan KPI fasilitas LBI', '{"dashboard":"L","wo_list":"L","act_logbook":"LE","pm_schedule":"L","gdk_summary":"L","notif_center":"L"}'::jsonb),
  ('admin_wh', 'Admin Gudang / WH', 'Approval PR/PO/RO, handover permintaan barang & Stock Opname', '{"dashboard":"L","gdk_summary":"L","gdk_purchasing":"LTEH","gdk_request":"LTEH","gdk_stock":"LTEH","gdk_sparepart":"LTE","notif_center":"L"}'::jsonb),
  ('admin_produksi', 'Admin Produksi', 'Pelaporan masalah mesin produksi & pemantauan status WO', '{"dashboard":"L","wo_list":"LT","act_logbook":"L","master_asset":"L","notif_center":"L"}'::jsonb),
  ('admin_qc', 'Admin QC', 'Verifikasi QC pada Activity FR.PMT.43-00 & Work Order', '{"dashboard":"L","wo_list":"LE","act_logbook":"LE","suhu_history":"L","notif_center":"L"}'::jsonb),
  ('manager', 'Manager (Read-Only)', 'Monitoring KPI, laporan & riwayat lintas modul tanpa edit', '{"dashboard":"L","wo_list":"L","act_logbook":"L","pm_schedule":"L","suhu_history":"L","lbi_layout":"L","gdk_summary":"L","notif_center":"L"}'::jsonb),
  ('viewer', 'Viewer (Read-Only)', 'Akses lihat terbatas untuk tamu/audit eksternal', '{"dashboard":"L","wo_list":"L","pm_schedule":"L","suhu_history":"L","lbi_layout":"L","notif_center":"L"}'::jsonb)
ON CONFLICT (role_key) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 3. Tabel Baru Fase 6: `audit_logs_archive`, `backup_snapshots`, `system_error_logs`
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.audit_logs_archive (
  id uuid PRIMARY KEY,
  occurred_at timestamptz NOT NULL,
  user_id uuid,
  username text NOT NULL DEFAULT 'system',
  aksi text NOT NULL,
  modul text NOT NULL,
  table_name text,
  record_id text,
  detail text DEFAULT '',
  old_data jsonb,
  new_data jsonb,
  device_info text DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz NOT NULL DEFAULT now(),
  archived_by uuid REFERENCES public.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_archive_occurred_at
  ON public.audit_logs_archive (occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_archive_modul
  ON public.audit_logs_archive (modul);

CREATE TABLE IF NOT EXISTS public.backup_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  snapshot_code text NOT NULL UNIQUE,
  snapshot_type text NOT NULL CHECK (snapshot_type IN ('MANUAL', 'AUTO', 'PRE_RESTORE', 'DOMAIN_EXPORT')),
  domain text NOT NULL DEFAULT 'ALL',
  storage_bucket text NOT NULL DEFAULT 'cmms-backups',
  storage_path text NOT NULL DEFAULT '',
  record_counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  file_size_bytes bigint NOT NULL DEFAULT 0,
  notes text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'Completed' CHECK (status IN ('Completed', 'Restored', 'Failed')),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_backup_snapshots_created_at
  ON public.backup_snapshots (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_backup_snapshots_type
  ON public.backup_snapshots (snapshot_type, created_at DESC);

CREATE TABLE IF NOT EXISTS public.system_error_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  username text NOT NULL DEFAULT 'system',
  modul text NOT NULL DEFAULT 'core',
  severity text NOT NULL DEFAULT 'error' CHECK (severity IN ('warning', 'error', 'critical')),
  error_code text NOT NULL DEFAULT '',
  message text NOT NULL,
  context jsonb NOT NULL DEFAULT '{}'::jsonb,
  resolved boolean NOT NULL DEFAULT false,
  resolved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  resolved_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_system_error_logs_occurred_at
  ON public.system_error_logs (occurred_at DESC);

-- ----------------------------------------------------------------------------
-- 4. RLS Ketat pada Tabel Fase 6 + Storage Bucket Private `cmms-backups`
-- ----------------------------------------------------------------------------
ALTER TABLE public.audit_logs_archive ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.backup_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_error_logs ENABLE ROW LEVEL SECURITY;

-- Pastikan audit_logs tidak memiliki policy DELETE/UPDATE terbuka (immutable!)
DROP POLICY IF EXISTS "audit_logs_delete_admin" ON public.audit_logs;
DROP POLICY IF EXISTS "audit_logs_update_admin" ON public.audit_logs;

-- audit_logs_archive: baca oleh admin/super_admin, tulis hanya lewat RPC SECURITY DEFINER
DROP POLICY IF EXISTS "audit_logs_archive_select_admin" ON public.audit_logs_archive;
CREATE POLICY "audit_logs_archive_select_admin"
  ON public.audit_logs_archive FOR SELECT TO authenticated
  USING (public.is_admin_or_super());

-- backup_snapshots: baca oleh admin/super_admin (untuk Log & Backup Grid), tulis khusus super_admin / RPC
DROP POLICY IF EXISTS "backup_snapshots_select_admin" ON public.backup_snapshots;
DROP POLICY IF EXISTS "backup_snapshots_write_super" ON public.backup_snapshots;
CREATE POLICY "backup_snapshots_select_admin"
  ON public.backup_snapshots FOR SELECT TO authenticated
  USING (public.is_admin_or_super());
CREATE POLICY "backup_snapshots_write_super"
  ON public.backup_snapshots FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- system_error_logs: baca & resolve oleh admin/super_admin, insert boleh authenticated aktif
DROP POLICY IF EXISTS "system_error_logs_select_admin" ON public.system_error_logs;
DROP POLICY IF EXISTS "system_error_logs_insert_auth" ON public.system_error_logs;
DROP POLICY IF EXISTS "system_error_logs_update_admin" ON public.system_error_logs;
CREATE POLICY "system_error_logs_select_admin"
  ON public.system_error_logs FOR SELECT TO authenticated
  USING (public.is_admin_or_super());
CREATE POLICY "system_error_logs_insert_auth"
  ON public.system_error_logs FOR INSERT TO authenticated
  WITH CHECK (public.is_authenticated_active());
CREATE POLICY "system_error_logs_update_admin"
  ON public.system_error_logs FOR UPDATE TO authenticated
  USING (public.is_admin_or_super())
  WITH CHECK (public.is_admin_or_super());

-- Storage bucket PRIVATE `cmms-backups` khusus Super Admin
INSERT INTO storage.buckets (id, name, public)
VALUES ('cmms-backups', 'cmms-backups', false)
ON CONFLICT (id) DO UPDATE SET public = false;

DO $$
DECLARE
  pol record;
BEGIN
  FOR pol IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND policyname LIKE 'cmms_backups_%'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects', pol.policyname);
  END LOOP;
END $$;

CREATE POLICY "cmms_backups_select_super"
  ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'cmms-backups' AND public.is_super_admin());
CREATE POLICY "cmms_backups_insert_super"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'cmms-backups' AND public.is_super_admin());
CREATE POLICY "cmms_backups_update_super"
  ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'cmms-backups' AND public.is_super_admin())
  WITH CHECK (bucket_id = 'cmms-backups' AND public.is_super_admin());
CREATE POLICY "cmms_backups_delete_super"
  ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'cmms-backups' AND public.is_super_admin());

-- Allow admin_or_super to also update notif.routing in app_settings via dedicated check
DROP POLICY IF EXISTS "app_settings_write_super" ON public.app_settings;
DROP POLICY IF EXISTS "app_settings_write_notif_admin" ON public.app_settings;
CREATE POLICY "app_settings_write_super"
  ON public.app_settings FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());
CREATE POLICY "app_settings_write_notif_admin"
  ON public.app_settings FOR ALL TO authenticated
  USING (public.is_admin_or_super() AND namespace IN ('notifikasi', 'gudangku'))
  WITH CHECK (public.is_admin_or_super() AND namespace IN ('notifikasi', 'gudangku'));

-- ----------------------------------------------------------------------------
-- 5. Fungsi RPC Fase 6 (`SECURITY DEFINER`, `SET search_path = public`)
-- ----------------------------------------------------------------------------

-- 5A. Tandai notifikasi sebagai sudah dibaca secara aman tanpa memberi izin tulis bebas
CREATE OR REPLACE FUNCTION public.rpc_mark_notifications_read(
  p_ids uuid[] DEFAULT NULL,
  p_mark_all boolean DEFAULT false
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id text;
  v_updated integer := 0;
BEGIN
  IF NOT public.is_authenticated_active() THEN
    RAISE EXCEPTION 'Akses ditolak: sesi tidak aktif.';
  END IF;

  SELECT u.id::text
  INTO v_user_id
  FROM public.users u
  WHERE u.auth_user_id = auth.uid()
    AND u.is_active = true
  LIMIT 1;

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Profil pengguna tidak ditemukan.';
  END IF;

  IF p_mark_all THEN
    UPDATE public.notifications n
    SET read_by = COALESCE(n.read_by, '[]'::jsonb) || to_jsonb(v_user_id)
    WHERE public.can_view_notification(n.target_audience)
      AND NOT (COALESCE(n.read_by, '[]'::jsonb) ? v_user_id);
    GET DIAGNOSTICS v_updated = ROW_COUNT;
  ELSIF p_ids IS NOT NULL AND array_length(p_ids, 1) > 0 THEN
    UPDATE public.notifications n
    SET read_by = COALESCE(n.read_by, '[]'::jsonb) || to_jsonb(v_user_id)
    WHERE n.id = ANY(p_ids)
      AND public.can_view_notification(n.target_audience)
      AND NOT (COALESCE(n.read_by, '[]'::jsonb) ? v_user_id);
    GET DIAGNOSTICS v_updated = ROW_COUNT;
  END IF;

  RETURN v_updated;
END;
$$;

-- 5B. Arsipkan Audit Log > N hari (default 365) ke `audit_logs_archive` secara atomik
CREATE OR REPLACE FUNCTION public.rpc_archive_old_audit_logs(
  p_days integer DEFAULT 365
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor record;
  v_cutoff timestamptz;
  v_archived integer := 0;
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin yang dapat mengarsipkan Audit Log.';
  END IF;

  IF p_days IS NULL OR p_days < 1 OR p_days > 3650 THEN
    RAISE EXCEPTION 'Rentang hari arsip harus antara 1 sampai 3650 hari.';
  END IF;

  SELECT id, username INTO v_actor
  FROM public.users
  WHERE auth_user_id = auth.uid()
  LIMIT 1;

  v_cutoff := now() - make_interval(days => p_days);

  WITH moved AS (
    DELETE FROM public.audit_logs
    WHERE occurred_at < v_cutoff
    RETURNING
      id, occurred_at, user_id, username, aksi, modul, table_name,
      record_id, detail, old_data, new_data, device_info, created_at
  )
  INSERT INTO public.audit_logs_archive (
    id, occurred_at, user_id, username, aksi, modul, table_name,
    record_id, detail, old_data, new_data, device_info, created_at,
    archived_at, archived_by
  )
  SELECT
    id, occurred_at, user_id, username, aksi, modul, table_name,
    record_id, detail, old_data, new_data, device_info, created_at,
    now(), v_actor.id
  FROM moved
  ON CONFLICT (id) DO NOTHING;

  GET DIAGNOSTICS v_archived = ROW_COUNT;

  INSERT INTO public.audit_logs (
    user_id, username, aksi, modul, table_name, record_id, detail, new_data
  ) VALUES (
    v_actor.id,
    COALESCE(v_actor.username, 'super_admin'),
    'ARCHIVE',
    'sys_audit',
    'audit_logs',
    format('cutoff_%sd', p_days),
    format('Mengarsipkan %s baris Audit Log lebih lama dari %s hari.', v_archived, p_days),
    jsonb_build_object('archived_count', v_archived, 'days', p_days, 'cutoff_at', v_cutoff)
  );

  RETURN jsonb_build_object(
    'archived_count', v_archived,
    'days', p_days,
    'cutoff_at', v_cutoff
  );
END;
$$;

-- 5C. Pemindai Kesehatan Data Lintas Modul (WO, PM, Gudangku, Layout LBI, Users/RBAC)
CREATE OR REPLACE FUNCTION public.rpc_run_data_health_check()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_issues jsonb := '[]'::jsonb;
  v_cnt integer;
  v_samples jsonb;
  v_critical integer := 0;
  v_warning integer := 0;
  v_healthy integer := 0;
  v_total_checks integer := 10;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: Kesehatan Data hanya dapat dijalankan oleh Admin / Super Admin.';
  END IF;

  -- Check 1: WO merujuk asset_id yang tidak ada di master_assets
  SELECT COUNT(*), COALESCE(jsonb_agg(jsonb_build_object('id', w.id, 'code', w.wo_number, 'info', w.status)) FILTER (WHERE rn <= 15), '[]'::jsonb)
  INTO v_cnt, v_samples
  FROM (
    SELECT w.id, w.wo_number, w.status, ROW_NUMBER() OVER (ORDER BY w.created_at DESC) AS rn
    FROM public.work_orders w
    LEFT JOIN public.master_assets a ON a.id = w.asset_id
    WHERE w.asset_id IS NOT NULL AND a.id IS NULL
  ) w;
  IF v_cnt > 0 THEN
    v_critical := v_critical + 1;
    v_issues := v_issues || jsonb_build_object(
      'key', 'wo_orphan_asset', 'domain', 'Work Order', 'severity', 'kritis',
      'title', 'Work Order merujuk aset tidak ditemukan',
      'description', format('%s Work Order memiliki asset_id yang tidak terdaftar di Master Aset Mesin.', v_cnt),
      'count', v_cnt, 'fix_action', NULL, 'samples', v_samples
    );
  ELSE
    v_healthy := v_healthy + 1;
  END IF;

  -- Check 2: WO aktif (Open / In Progress) tanpa teknisi ditugaskan
  SELECT COUNT(*), COALESCE(jsonb_agg(jsonb_build_object('id', w.id, 'code', w.wo_number, 'info', w.status)) FILTER (WHERE rn <= 15), '[]'::jsonb)
  INTO v_cnt, v_samples
  FROM (
    SELECT w.id, w.wo_number, w.status, ROW_NUMBER() OVER (ORDER BY w.created_at DESC) AS rn
    FROM public.work_orders w
    WHERE w.status IN ('Open', 'In Progress')
      AND w.assigned_technician_id IS NULL
      AND (w.multi_pic IS NULL OR jsonb_array_length(w.multi_pic) = 0)
  ) w;
  IF v_cnt > 0 THEN
    v_warning := v_warning + 1;
    v_issues := v_issues || jsonb_build_object(
      'key', 'wo_unassigned_active', 'domain', 'Work Order', 'severity', 'waspada',
      'title', 'WO Open / In Progress belum memiliki teknisi',
      'description', format('%s Work Order aktif belum memiliki teknisi pelaksana yang ditugaskan.', v_cnt),
      'count', v_cnt, 'fix_action', NULL, 'samples', v_samples
    );
  ELSE
    v_healthy := v_healthy + 1;
  END IF;

  -- Check 3: WO dengan downtime negatif
  SELECT COUNT(*), COALESCE(jsonb_agg(jsonb_build_object('id', w.id, 'code', w.wo_number, 'info', format('%s mnt', w.downtime_minutes))) FILTER (WHERE rn <= 15), '[]'::jsonb)
  INTO v_cnt, v_samples
  FROM (
    SELECT w.id, w.wo_number, w.downtime_minutes, ROW_NUMBER() OVER (ORDER BY w.created_at DESC) AS rn
    FROM public.work_orders w
    WHERE COALESCE(w.downtime_minutes, 0) < 0
  ) w;
  IF v_cnt > 0 THEN
    v_warning := v_warning + 1;
    v_issues := v_issues || jsonb_build_object(
      'key', 'wo_negative_downtime', 'domain', 'Work Order', 'severity', 'waspada',
      'title', 'Work Order memiliki nilai downtime negatif',
      'description', format('%s Work Order tercatat memiliki downtime_minutes < 0.', v_cnt),
      'count', v_cnt, 'fix_action', 'normalize_wo_negative_downtime', 'samples', v_samples
    );
  ELSE
    v_healthy := v_healthy + 1;
  END IF;

  -- Check 4: Sparepart dengan stok aktual negatif
  SELECT COUNT(*), COALESCE(jsonb_agg(jsonb_build_object('id', s.id, 'code', s.part_code, 'info', format('%s %s', s.current_stock, s.unit))) FILTER (WHERE rn <= 15), '[]'::jsonb)
  INTO v_cnt, v_samples
  FROM (
    SELECT s.id, s.part_code, s.current_stock, s.unit, ROW_NUMBER() OVER (ORDER BY s.current_stock ASC) AS rn
    FROM public.master_spareparts s
    WHERE COALESCE(s.current_stock, 0) < 0
  ) s;
  IF v_cnt > 0 THEN
    v_critical := v_critical + 1;
    v_issues := v_issues || jsonb_build_object(
      'key', 'sp_negative_stock', 'domain', 'Gudangku', 'severity', 'kritis',
      'title', 'Stok sparepart bernilai negatif',
      'description', format('%s SKU sparepart memiliki saldo current_stock < 0. Perlu Stock Opname atau koreksi RO.', v_cnt),
      'count', v_cnt, 'fix_action', NULL, 'samples', v_samples
    );
  ELSE
    v_healthy := v_healthy + 1;
  END IF;

  -- Check 5: Sparepart dengan stok_reservasi negatif atau melebihi stok fisik
  SELECT COUNT(*), COALESCE(jsonb_agg(jsonb_build_object('id', s.id, 'code', s.part_code, 'info', format('Rsv %s / Stok %s', s.stok_reservasi, s.current_stock))) FILTER (WHERE rn <= 15), '[]'::jsonb)
  INTO v_cnt, v_samples
  FROM (
    SELECT s.id, s.part_code, COALESCE(s.stok_reservasi, 0) AS stok_reservasi, s.current_stock,
           ROW_NUMBER() OVER (ORDER BY s.part_code ASC) AS rn
    FROM public.master_spareparts s
    WHERE COALESCE(s.stok_reservasi, 0) < 0
       OR (COALESCE(s.stok_reservasi, 0) > GREATEST(COALESCE(s.current_stock, 0), 0))
  ) s;
  IF v_cnt > 0 THEN
    v_warning := v_warning + 1;
    v_issues := v_issues || jsonb_build_object(
      'key', 'sp_reservation_mismatch', 'domain', 'Gudangku', 'severity', 'waspada',
      'title', 'Stok reservasi anomali / melebihi stok fisik',
      'description', format('%s SKU memiliki nilai stok_reservasi negatif atau lebih besar dari saldo fisik.', v_cnt),
      'count', v_cnt, 'fix_action', 'clamp_negative_reservation', 'samples', v_samples
    );
  ELSE
    v_healthy := v_healthy + 1;
  END IF;

  -- Check 6: Sparepart belum memiliki base_uom_id (Multi-Satuan)
  SELECT COUNT(*), COALESCE(jsonb_agg(jsonb_build_object('id', s.id, 'code', s.part_code, 'info', COALESCE(s.unit, '-'))) FILTER (WHERE rn <= 15), '[]'::jsonb)
  INTO v_cnt, v_samples
  FROM (
    SELECT s.id, s.part_code, s.unit, ROW_NUMBER() OVER (ORDER BY s.part_code ASC) AS rn
    FROM public.master_spareparts s
    WHERE s.base_uom_id IS NULL
  ) s;
  IF v_cnt > 0 THEN
    v_warning := v_warning + 1;
    v_issues := v_issues || jsonb_build_object(
      'key', 'sp_missing_base_uom', 'domain', 'Gudangku', 'severity', 'waspada',
      'title', 'Master Sparepart belum tertaut base_uom_id',
      'description', format('%s SKU belum memiliki tautan base_uom_id ke tabel uom_units.', v_cnt),
      'count', v_cnt, 'fix_action', 'sync_sparepart_base_uom', 'samples', v_samples
    );
  ELSE
    v_healthy := v_healthy + 1;
  END IF;

  -- Check 7: Aset ikut PM aktif tetapi belum memiliki jadwal di pm_plans
  SELECT COUNT(*), COALESCE(jsonb_agg(jsonb_build_object('id', a.id, 'code', a.asset_code, 'info', a.asset_name)) FILTER (WHERE rn <= 15), '[]'::jsonb)
  INTO v_cnt, v_samples
  FROM (
    SELECT a.id, a.asset_code, a.asset_name, ROW_NUMBER() OVER (ORDER BY a.asset_code ASC) AS rn
    FROM public.master_assets a
    WHERE COALESCE(a.ikut_pm, false) = true
      AND a.tgl_disposan IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.pm_plans p
        WHERE p.asset_id = a.id AND p.is_active = true
      )
  ) a;
  IF v_cnt > 0 THEN
    v_warning := v_warning + 1;
    v_issues := v_issues || jsonb_build_object(
      'key', 'pm_asset_without_plan', 'domain', 'Preventive PM', 'severity', 'waspada',
      'title', 'Aset bertanda Ikut PM belum memiliki jadwal PM aktif',
      'description', format('%s aset aktif ditandai ikut_pm=true namun belum punya jadwal di pm_plans.', v_cnt),
      'count', v_cnt, 'fix_action', NULL, 'samples', v_samples
    );
  ELSE
    v_healthy := v_healthy + 1;
  END IF;

  -- Check 8: PM Plan aktif dengan asset_id yatim / aset sudah disposan
  SELECT COUNT(*), COALESCE(jsonb_agg(jsonb_build_object('id', p.id, 'code', p.plan_code, 'info', p.mesin)) FILTER (WHERE rn <= 15), '[]'::jsonb)
  INTO v_cnt, v_samples
  FROM (
    SELECT p.id, p.plan_code, p.mesin, ROW_NUMBER() OVER (ORDER BY p.plan_code ASC) AS rn
    FROM public.pm_plans p
    LEFT JOIN public.master_assets a ON a.id = p.asset_id
    WHERE p.is_active = true
      AND p.asset_id IS NOT NULL
      AND (a.id IS NULL OR a.tgl_disposan IS NOT NULL)
  ) p;
  IF v_cnt > 0 THEN
    v_warning := v_warning + 1;
    v_issues := v_issues || jsonb_build_object(
      'key', 'pm_orphan_plan', 'domain', 'Preventive PM', 'severity', 'waspada',
      'title', 'Jadwal PM aktif merujuk aset hilang/disposan',
      'description', format('%s jadwal PM aktif masih menunjuk aset yang hilang atau sudah disposan.', v_cnt),
      'count', v_cnt, 'fix_action', 'deactivate_orphan_pm_plans', 'samples', v_samples
    );
  ELSE
    v_healthy := v_healthy + 1;
  END IF;

  -- Check 9: Titik Layout LBI yatim (area / asset / sparepart hilang)
  IF to_regclass('public.lbi_layout_items') IS NOT NULL THEN
    SELECT COUNT(*), COALESCE(jsonb_agg(jsonb_build_object('id', i.id, 'code', i.item_code, 'info', i.layer_key)) FILTER (WHERE rn <= 15), '[]'::jsonb)
    INTO v_cnt, v_samples
    FROM (
      SELECT i.id, i.item_code, i.layer_key, ROW_NUMBER() OVER (ORDER BY i.item_code ASC) AS rn
      FROM public.lbi_layout_items i
      LEFT JOIN public.lbi_areas ar ON ar.id = i.area_id
      LEFT JOIN public.master_assets a ON a.id = i.asset_id
      LEFT JOIN public.master_spareparts sp ON sp.id = i.sparepart_id
      WHERE ar.id IS NULL
         OR (i.asset_id IS NOT NULL AND a.id IS NULL)
         OR (i.sparepart_id IS NOT NULL AND sp.id IS NULL)
    ) i;
    IF v_cnt > 0 THEN
      v_critical := v_critical + 1;
      v_issues := v_issues || jsonb_build_object(
        'key', 'lbi_orphan_items', 'domain', 'Layout LBI', 'severity', 'kritis',
        'title', 'Titik Layout LBI memiliki relasi yatim',
        'description', format('%s titik denah merujuk area, aset, atau sparepart yang tidak lagi ada.', v_cnt),
        'count', v_cnt, 'fix_action', NULL, 'samples', v_samples
      );
    ELSE
      v_healthy := v_healthy + 1;
    END IF;
  ELSE
    v_healthy := v_healthy + 1;
  END IF;

  -- Check 10: Integritas RBAC — super_admin tidak boleh ada di Master Teknisi & user aktif wajib punya auth_user_id
  SELECT COUNT(*), COALESCE(jsonb_agg(jsonb_build_object('id', x.id, 'code', x.code, 'info', x.reason)) FILTER (WHERE rn <= 15), '[]'::jsonb)
  INTO v_cnt, v_samples
  FROM (
    SELECT id, code, reason, ROW_NUMBER() OVER (ORDER BY code ASC) AS rn
    FROM (
      SELECT t.id, t.nama AS code, 'Super Admin terdaftar di tabel technicians' AS reason
      FROM public.technicians t
      JOIN public.users u ON u.id = t.user_id
      WHERE u.role = 'super_admin'
      UNION ALL
      SELECT u.id, u.username AS code, 'User aktif belum terhubung auth_user_id' AS reason
      FROM public.users u
      WHERE u.is_active = true AND u.auth_user_id IS NULL
    ) combined
  ) x;
  IF v_cnt > 0 THEN
    v_critical := v_critical + 1;
    v_issues := v_issues || jsonb_build_object(
      'key', 'rbac_user_integrity', 'domain', 'Sistem & RBAC', 'severity', 'kritis',
      'title', 'Anomali integritas akun / aturan Super Admin bukan teknisi',
      'description', format('%s temuan pada sinkronisasi auth_user_id atau keberadaan Super Admin di Master Teknisi.', v_cnt),
      'count', v_cnt, 'fix_action', 'remove_super_admin_from_technicians', 'samples', v_samples
    );
  ELSE
    v_healthy := v_healthy + 1;
  END IF;

  RETURN jsonb_build_object(
    'checked_at', now(),
    'total_checks', v_total_checks,
    'healthy_checks', v_healthy,
    'warning_count', v_warning,
    'critical_count', v_critical,
    'health_score', ROUND((v_healthy::numeric / GREATEST(v_total_checks, 1)) * 100)::integer,
    'issues', v_issues
  );
END;
$$;

-- 5D. Aksi Perbaikan Aman Kesehatan Data (tercatat di audit_logs)
CREATE OR REPLACE FUNCTION public.rpc_repair_data_health_issue(
  p_action text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor record;
  v_fixed integer := 0;
  v_msg text := '';
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: perbaikan data hanya untuk Admin / Super Admin.';
  END IF;

  SELECT id, username INTO v_actor
  FROM public.users
  WHERE auth_user_id = auth.uid()
  LIMIT 1;

  IF p_action = 'sync_sparepart_base_uom' THEN
    -- Pastikan satuan dasar yang belum ada di uom_units dibuat terlebih dahulu
    INSERT INTO public.uom_units (kode_satuan, nama_satuan, is_active)
    SELECT DISTINCT UPPER(TRIM(sp.unit)), UPPER(TRIM(sp.unit)), true
    FROM public.master_spareparts sp
    WHERE sp.base_uom_id IS NULL
      AND NULLIF(TRIM(COALESCE(sp.unit, '')), '') IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.uom_units u
        WHERE UPPER(TRIM(u.kode_satuan)) = UPPER(TRIM(sp.unit))
      );

    UPDATE public.master_spareparts sp
    SET base_uom_id = u.id,
        updated_at = now()
    FROM public.uom_units u
    WHERE sp.base_uom_id IS NULL
      AND UPPER(TRIM(COALESCE(NULLIF(sp.unit, ''), 'PCS'))) = UPPER(TRIM(u.kode_satuan));
    GET DIAGNOSTICS v_fixed = ROW_COUNT;
    v_msg := format('%s SKU sparepart berhasil ditautkan ke base_uom_id.', v_fixed);

  ELSIF p_action = 'clamp_negative_reservation' THEN
    UPDATE public.master_spareparts
    SET stok_reservasi = GREATEST(0, LEAST(COALESCE(stok_reservasi, 0), GREATEST(COALESCE(current_stock, 0), 0))),
        updated_at = now()
    WHERE COALESCE(stok_reservasi, 0) < 0
       OR COALESCE(stok_reservasi, 0) > GREATEST(COALESCE(current_stock, 0), 0);
    GET DIAGNOSTICS v_fixed = ROW_COUNT;
    v_msg := format('%s SKU sparepart telah dinormalisasi stok reservasinya.', v_fixed);

  ELSIF p_action = 'normalize_wo_negative_downtime' THEN
    UPDATE public.work_orders
    SET downtime_minutes = 0,
        updated_at = now()
    WHERE COALESCE(downtime_minutes, 0) < 0;
    GET DIAGNOSTICS v_fixed = ROW_COUNT;
    v_msg := format('%s Work Order dengan downtime negatif telah dinormalisasi menjadi 0.', v_fixed);

  ELSIF p_action = 'deactivate_orphan_pm_plans' THEN
    UPDATE public.pm_plans p
    SET is_active = false,
        updated_at = now()
    WHERE p.is_active = true
      AND p.asset_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.master_assets a
        WHERE a.id = p.asset_id AND a.tgl_disposan IS NULL
      );
    GET DIAGNOSTICS v_fixed = ROW_COUNT;
    v_msg := format('%s jadwal PM yatim/disposan telah dinonaktifkan dengan aman.', v_fixed);

  ELSIF p_action = 'remove_super_admin_from_technicians' THEN
    DELETE FROM public.technicians t
    USING public.users u
    WHERE t.user_id = u.id
      AND u.role = 'super_admin';
    GET DIAGNOSTICS v_fixed = ROW_COUNT;
    v_msg := format('%s baris Super Admin dikeluarkan dari Master Teknisi.', v_fixed);

  ELSE
    RAISE EXCEPTION 'Aksi perbaikan tidak dikenal: %', p_action;
  END IF;

  INSERT INTO public.audit_logs (
    user_id, username, aksi, modul, table_name, record_id, detail, new_data
  ) VALUES (
    v_actor.id,
    COALESCE(v_actor.username, 'admin'),
    'REPAIR',
    'sys_health',
    'data_health',
    p_action,
    v_msg,
    jsonb_build_object('action', p_action, 'fixed_count', v_fixed)
  );

  RETURN jsonb_build_object('action', p_action, 'fixed_count', v_fixed, 'message', v_msg);
END;
$$;

-- 5E. Ekspor Snapshot Data Sistem (untuk Backup JSON/XLSX & Log/Backup Grid)
CREATE OR REPLACE FUNCTION public.rpc_export_system_snapshot(
  p_domain text DEFAULT 'ALL'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_domain text := UPPER(COALESCE(NULLIF(trim(p_domain), ''), 'ALL'));
  v_payload jsonb := '{}'::jsonb;
BEGIN
  IF v_domain = 'ALL' THEN
    IF NOT public.is_super_admin() THEN
      RAISE EXCEPTION 'Akses ditolak: Full Snapshot hanya untuk Super Admin.';
    END IF;
  ELSE
    IF NOT public.is_admin_or_super() THEN
      RAISE EXCEPTION 'Akses ditolak: Ekspor domain hanya untuk Admin / Super Admin.';
    END IF;
  END IF;

  IF v_domain = 'ALL' THEN
    v_payload := jsonb_build_object(
      'meta', jsonb_build_object('domain', 'ALL', 'exported_at', now(), 'schema_version', 'phase6'),
      'tables', jsonb_build_object(
        'app_settings', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM public.app_settings t), '[]'::jsonb),
        'app_roles', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM public.app_roles t), '[]'::jsonb),
        'uom_units', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM public.uom_units t), '[]'::jsonb),
        'sparepart_categories', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM public.sparepart_categories t), '[]'::jsonb),
        'asset_categories', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM public.asset_categories t), '[]'::jsonb),
        'vendors', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM public.vendors t), '[]'::jsonb),
        'master_areas', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM public.master_areas t), '[]'::jsonb),
        'master_rooms', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM public.master_rooms t), '[]'::jsonb),
        'master_activity_types', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM public.master_activity_types t), '[]'::jsonb),
        'tools_master', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM public.tools_master t), '[]'::jsonb),
        'master_assets', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM public.master_assets t), '[]'::jsonb),
        'master_spareparts', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM public.master_spareparts t), '[]'::jsonb),
        'shift_schedules', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM public.shift_schedules t), '[]'::jsonb),
        'monitoring_items', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM public.monitoring_items t), '[]'::jsonb)
      )
    );
  ELSIF v_domain = 'WO' THEN
    v_payload := jsonb_build_object(
      'meta', jsonb_build_object('domain', 'WO', 'exported_at', now()),
      'tables', jsonb_build_object(
        'work_orders', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM (SELECT * FROM public.work_orders ORDER BY created_at DESC LIMIT 1000) t), '[]'::jsonb),
        'work_order_parts', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM (SELECT * FROM public.work_order_parts ORDER BY created_at DESC LIMIT 1500) t), '[]'::jsonb),
        'machine_issue_reports', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM (SELECT * FROM public.machine_issue_reports ORDER BY created_at DESC LIMIT 500) t), '[]'::jsonb)
      )
    );
  ELSIF v_domain = 'PM' THEN
    v_payload := jsonb_build_object(
      'meta', jsonb_build_object('domain', 'PM', 'exported_at', now()),
      'tables', jsonb_build_object(
        'pm_plans', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM public.pm_plans t), '[]'::jsonb),
        'pm_histories', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM (SELECT * FROM public.pm_histories ORDER BY tanggal DESC LIMIT 1500) t), '[]'::jsonb),
        'pm_schedule_revisions', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM (SELECT * FROM public.pm_schedule_revisions ORDER BY diajukan_pada DESC LIMIT 500) t), '[]'::jsonb)
      )
    );
  ELSIF v_domain = 'GUDANGKU' THEN
    v_payload := jsonb_build_object(
      'meta', jsonb_build_object('domain', 'GUDANGKU', 'exported_at', now()),
      'tables', jsonb_build_object(
        'master_spareparts', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM public.master_spareparts t), '[]'::jsonb),
        'purchase_requests', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM (SELECT * FROM public.purchase_requests ORDER BY created_at DESC LIMIT 1000) t), '[]'::jsonb),
        'purchase_orders', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM (SELECT * FROM public.purchase_orders ORDER BY created_at DESC LIMIT 1000) t), '[]'::jsonb),
        'receiving_orders', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM (SELECT * FROM public.receiving_orders ORDER BY created_at DESC LIMIT 1000) t), '[]'::jsonb),
        'sparepart_transactions', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM (SELECT * FROM public.sparepart_transactions ORDER BY created_at DESC LIMIT 1500) t), '[]'::jsonb)
      )
    );
  ELSIF v_domain = 'USERS_AUDIT' THEN
    v_payload := jsonb_build_object(
      'meta', jsonb_build_object('domain', 'USERS_AUDIT', 'exported_at', now()),
      'tables', jsonb_build_object(
        'users', COALESCE((SELECT jsonb_agg(to_jsonb(t) - 'password') FROM public.users t), '[]'::jsonb),
        'audit_logs', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM (SELECT * FROM public.audit_logs ORDER BY occurred_at DESC LIMIT 1500) t), '[]'::jsonb),
        'system_error_logs', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM (SELECT * FROM public.system_error_logs ORDER BY occurred_at DESC LIMIT 500) t), '[]'::jsonb)
      )
    );
  ELSE
    RAISE EXCEPTION 'Domain snapshot tidak dikenal: %', v_domain;
  END IF;

  RETURN v_payload;
END;
$$;

-- 5F. Catat Metadata Backup / PRE_RESTORE Snapshot
CREATE OR REPLACE FUNCTION public.rpc_prepare_pre_restore_snapshot(
  p_notes text DEFAULT '',
  p_snapshot_type text DEFAULT 'PRE_RESTORE',
  p_domain text DEFAULT 'ALL',
  p_storage_path text DEFAULT '',
  p_file_size bigint DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor record;
  v_type text := UPPER(COALESCE(NULLIF(trim(p_snapshot_type), ''), 'PRE_RESTORE'));
  v_code text;
  v_counts jsonb;
  v_id uuid;
BEGIN
  IF v_type IN ('PRE_RESTORE', 'MANUAL', 'AUTO') THEN
    IF NOT public.is_super_admin() THEN
      RAISE EXCEPTION 'Akses ditolak: hanya Super Admin yang dapat membuat snapshot %.', v_type;
    END IF;
  ELSE
    IF NOT public.is_admin_or_super() THEN
      RAISE EXCEPTION 'Akses ditolak: hanya Admin / Super Admin yang dapat mencatat ekspor domain.';
    END IF;
  END IF;

  IF v_type NOT IN ('MANUAL', 'AUTO', 'PRE_RESTORE', 'DOMAIN_EXPORT') THEN
    RAISE EXCEPTION 'Tipe snapshot tidak valid: %', v_type;
  END IF;

  SELECT id, username, full_name INTO v_actor
  FROM public.users
  WHERE auth_user_id = auth.uid()
  LIMIT 1;

  v_code := format(
    '%s-%s-%s',
    CASE v_type WHEN 'PRE_RESTORE' THEN 'PRE' WHEN 'DOMAIN_EXPORT' THEN 'EXP' ELSE 'BKP' END,
    to_char(now() AT TIME ZONE 'Asia/Jakarta', 'YYYYMMDD-HH24MISS'),
    substring(replace(gen_random_uuid()::text, '-', ''), 1, 4)
  );

  v_counts := jsonb_build_object(
    'users', (SELECT COUNT(*) FROM public.users),
    'master_assets', (SELECT COUNT(*) FROM public.master_assets),
    'master_spareparts', (SELECT COUNT(*) FROM public.master_spareparts),
    'work_orders', (SELECT COUNT(*) FROM public.work_orders),
    'pm_plans', (SELECT COUNT(*) FROM public.pm_plans),
    'pm_histories', (SELECT COUNT(*) FROM public.pm_histories),
    'activity_logs', (SELECT COUNT(*) FROM public.activity_logs),
    'purchase_orders', (SELECT COUNT(*) FROM public.purchase_orders),
    'audit_logs', (SELECT COUNT(*) FROM public.audit_logs)
  );

  INSERT INTO public.backup_snapshots (
    snapshot_code, snapshot_type, domain, storage_bucket, storage_path,
    record_counts, file_size_bytes, notes, status, created_by, created_by_name
  ) VALUES (
    v_code,
    v_type,
    UPPER(COALESCE(NULLIF(trim(p_domain), ''), 'ALL')),
    'cmms-backups',
    COALESCE(p_storage_path, ''),
    v_counts,
    GREATEST(0, COALESCE(p_file_size, 0)),
    COALESCE(trim(p_notes), ''),
    'Completed',
    v_actor.id,
    COALESCE(v_actor.full_name, v_actor.username, 'Super Admin')
  )
  RETURNING id INTO v_id;

  INSERT INTO public.audit_logs (
    user_id, username, aksi, modul, table_name, record_id, detail, new_data
  ) VALUES (
    v_actor.id,
    COALESCE(v_actor.username, 'super_admin'),
    'BACKUP',
    'sys_backup',
    'backup_snapshots',
    v_code,
    format('Snapshot %s (%s) berhasil dibuat.', v_code, v_type),
    jsonb_build_object('snapshot_id', v_id, 'snapshot_type', v_type, 'domain', p_domain, 'record_counts', v_counts)
  );

  RETURN jsonb_build_object(
    'id', v_id,
    'snapshot_code', v_code,
    'snapshot_type', v_type,
    'record_counts', v_counts,
    'created_at', now()
  );
END;
$$;

-- 5G. Eksekusi Restore Terproteksi (Wajib Super Admin + Konfirmasi 'RESTORE' + PRE_RESTORE Snapshot)
CREATE OR REPLACE FUNCTION public.rpc_execute_restore(
  p_confirmation text,
  p_snapshot_payload jsonb,
  p_pre_restore_snapshot_id uuid,
  p_notes text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor record;
  v_pre_rec record;
  v_tables jsonb;
  v_row jsonb;
  v_restored_tables jsonb := '{}'::jsonb;
  v_cnt integer;
  v_total integer := 0;
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin yang dapat melakukan Restore sistem.';
  END IF;

  IF trim(COALESCE(p_confirmation, '')) <> 'RESTORE' THEN
    RAISE EXCEPTION 'Konfirmasi tidak valid: wajib ketik tepat "RESTORE" (huruf kapital).';
  END IF;

  SELECT id, snapshot_code, snapshot_type, created_at
  INTO v_pre_rec
  FROM public.backup_snapshots
  WHERE id = p_pre_restore_snapshot_id
    AND snapshot_type = 'PRE_RESTORE'
    AND status = 'Completed'
    AND created_at >= now() - interval '30 minutes'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Snapshot PRE_RESTORE baru (maks. 30 menit & belum terpakai) wajib dibuat sebelum menjalankan Restore.';
  END IF;

  IF p_snapshot_payload IS NULL OR jsonb_typeof(p_snapshot_payload -> 'tables') <> 'object' THEN
    RAISE EXCEPTION 'Format file snapshot tidak valid (properti "tables" tidak ditemukan).';
  END IF;

  SELECT id, username, full_name INTO v_actor
  FROM public.users
  WHERE auth_user_id = auth.uid()
  LIMIT 1;

  v_tables := p_snapshot_payload -> 'tables';

  -- 1. Restore app_settings (idempotent upsert)
  IF jsonb_typeof(v_tables -> 'app_settings') = 'array' THEN
    v_cnt := 0;
    FOR v_row IN SELECT * FROM jsonb_array_elements(v_tables -> 'app_settings') LOOP
      IF NULLIF(trim(COALESCE(v_row ->> 'key', '')), '') IS NOT NULL THEN
        INSERT INTO public.app_settings (key, namespace, value, keterangan, updated_by, updated_at)
        VALUES (
          v_row ->> 'key',
          CASE
            WHEN (v_row ->> 'namespace') IN ('core', 'fitur', 'pm', 'wo', 'suhu', 'gudangku', 'notifikasi', 'sistem')
            THEN v_row ->> 'namespace'
            ELSE 'core'
          END,
          COALESCE(v_row -> 'value', 'null'::jsonb),
          COALESCE(v_row ->> 'keterangan', ''),
          v_actor.id,
          now()
        )
        ON CONFLICT (key) DO UPDATE SET
          namespace = EXCLUDED.namespace,
          value = EXCLUDED.value,
          keterangan = EXCLUDED.keterangan,
          updated_by = v_actor.id,
          updated_at = now();
        v_cnt := v_cnt + 1;
      END IF;
    END LOOP;
    v_restored_tables := v_restored_tables || jsonb_build_object('app_settings', v_cnt);
    v_total := v_total + v_cnt;
  END IF;

  -- 2. Restore app_roles
  IF jsonb_typeof(v_tables -> 'app_roles') = 'array' THEN
    v_cnt := 0;
    FOR v_row IN SELECT * FROM jsonb_array_elements(v_tables -> 'app_roles') LOOP
      IF NULLIF(trim(COALESCE(v_row ->> 'role_key', '')), '') IS NOT NULL THEN
        INSERT INTO public.app_roles (role_key, nama_role, deskripsi, default_menu_access, updated_at)
        VALUES (
          v_row ->> 'role_key',
          COALESCE(NULLIF(v_row ->> 'nama_role', ''), v_row ->> 'role_key'),
          COALESCE(v_row ->> 'deskripsi', ''),
          COALESCE(v_row -> 'default_menu_access', '{}'::jsonb),
          now()
        )
        ON CONFLICT (role_key) DO UPDATE SET
          nama_role = EXCLUDED.nama_role,
          deskripsi = EXCLUDED.deskripsi,
          default_menu_access = EXCLUDED.default_menu_access,
          updated_at = now();
        v_cnt := v_cnt + 1;
      END IF;
    END LOOP;
    v_restored_tables := v_restored_tables || jsonb_build_object('app_roles', v_cnt);
    v_total := v_total + v_cnt;
  END IF;

  -- 3. Restore uom_units
  IF jsonb_typeof(v_tables -> 'uom_units') = 'array' THEN
    v_cnt := 0;
    FOR v_row IN SELECT * FROM jsonb_array_elements(v_tables -> 'uom_units') LOOP
      IF NULLIF(trim(COALESCE(v_row ->> 'kode_satuan', '')), '') IS NOT NULL THEN
        INSERT INTO public.uom_units (kode_satuan, nama_satuan, is_active, updated_at)
        VALUES (
          v_row ->> 'kode_satuan',
          COALESCE(NULLIF(v_row ->> 'nama_satuan', ''), v_row ->> 'kode_satuan'),
          COALESCE((v_row ->> 'is_active')::boolean, true),
          now()
        )
        ON CONFLICT (kode_satuan) DO UPDATE SET
          nama_satuan = EXCLUDED.nama_satuan,
          is_active = EXCLUDED.is_active,
          updated_at = now();
        v_cnt := v_cnt + 1;
      END IF;
    END LOOP;
    v_restored_tables := v_restored_tables || jsonb_build_object('uom_units', v_cnt);
    v_total := v_total + v_cnt;
  END IF;

  -- 4. Restore vendors
  IF jsonb_typeof(v_tables -> 'vendors') = 'array' THEN
    v_cnt := 0;
    FOR v_row IN SELECT * FROM jsonb_array_elements(v_tables -> 'vendors') LOOP
      IF NULLIF(trim(COALESCE(v_row ->> 'vendor_code', '')), '') IS NOT NULL THEN
        INSERT INTO public.vendors (vendor_code, nama_vendor, kontak, telepon, email, alamat, status, updated_at)
        VALUES (
          v_row ->> 'vendor_code',
          COALESCE(NULLIF(v_row ->> 'nama_vendor', ''), v_row ->> 'vendor_code'),
          COALESCE(v_row ->> 'kontak', ''),
          COALESCE(v_row ->> 'telepon', ''),
          COALESCE(v_row ->> 'email', ''),
          COALESCE(v_row ->> 'alamat', ''),
          CASE WHEN (v_row ->> 'status') IN ('Aktif', 'Nonaktif') THEN v_row ->> 'status' ELSE 'Aktif' END,
          now()
        )
        ON CONFLICT (vendor_code) DO UPDATE SET
          nama_vendor = EXCLUDED.nama_vendor,
          kontak = EXCLUDED.kontak,
          telepon = EXCLUDED.telepon,
          email = EXCLUDED.email,
          alamat = EXCLUDED.alamat,
          status = EXCLUDED.status,
          updated_at = now();
        v_cnt := v_cnt + 1;
      END IF;
    END LOOP;
    v_restored_tables := v_restored_tables || jsonb_build_object('vendors', v_cnt);
    v_total := v_total + v_cnt;
  END IF;

  -- 5. Restore shift_schedules
  IF jsonb_typeof(v_tables -> 'shift_schedules') = 'array' THEN
    v_cnt := 0;
    FOR v_row IN SELECT * FROM jsonb_array_elements(v_tables -> 'shift_schedules') LOOP
      IF (v_row ->> 'shift') IS NOT NULL THEN
        INSERT INTO public.shift_schedules (
          shift, label, start_time, end_time, deadline_time,
          edit_window_minutes, versi_jadwal, is_active,
          connected_modules, module_windows, updated_by, updated_at
        ) VALUES (
          (v_row ->> 'shift')::integer,
          COALESCE(v_row ->> 'label', format('Shift %s', v_row ->> 'shift')),
          COALESCE(v_row ->> 'start_time', '07:00'),
          COALESCE(v_row ->> 'end_time', '15:00'),
          COALESCE(v_row ->> 'deadline_time', '15:15'),
          COALESCE((v_row ->> 'edit_window_minutes')::integer, 15),
          COALESCE((v_row ->> 'versi_jadwal')::integer, 1),
          COALESCE((v_row ->> 'is_active')::boolean, true),
          COALESCE(v_row -> 'connected_modules', '{"wo":true,"activity":true,"pm":true,"suhu":true}'::jsonb),
          COALESCE(v_row -> 'module_windows', '{}'::jsonb),
          v_actor.id,
          now()
        )
        ON CONFLICT (shift) DO UPDATE SET
          label = EXCLUDED.label,
          start_time = EXCLUDED.start_time,
          end_time = EXCLUDED.end_time,
          deadline_time = EXCLUDED.deadline_time,
          edit_window_minutes = EXCLUDED.edit_window_minutes,
          is_active = EXCLUDED.is_active,
          connected_modules = EXCLUDED.connected_modules,
          module_windows = EXCLUDED.module_windows,
          updated_by = v_actor.id,
          updated_at = now();
        v_cnt := v_cnt + 1;
      END IF;
    END LOOP;
    v_restored_tables := v_restored_tables || jsonb_build_object('shift_schedules', v_cnt);
    v_total := v_total + v_cnt;
  END IF;

  -- Tandai snapshot PRE_RESTORE sudah terpakai untuk operasi restore
  UPDATE public.backup_snapshots
  SET status = 'Restored',
      notes = CASE WHEN notes = '' THEN format('Dipakai sebelum restore (%s)', COALESCE(NULLIF(trim(p_notes), ''), 'manual'))
                   ELSE notes || format(' | Restore: %s', COALESCE(NULLIF(trim(p_notes), ''), 'manual')) END
  WHERE id = v_pre_rec.id;

  INSERT INTO public.audit_logs (
    user_id, username, aksi, modul, table_name, record_id, detail, new_data
  ) VALUES (
    v_actor.id,
    COALESCE(v_actor.username, 'super_admin'),
    'RESTORE',
    'sys_backup',
    'backup_snapshots',
    v_pre_rec.snapshot_code,
    format('Restore terproteksi selesai (%s baris dipulihkan, PRE_RESTORE: %s).', v_total, v_pre_rec.snapshot_code),
    jsonb_build_object('pre_restore_code', v_pre_rec.snapshot_code, 'restored_tables', v_restored_tables, 'total_rows', v_total)
  );

  RETURN jsonb_build_object(
    'pre_restore_snapshot_code', v_pre_rec.snapshot_code,
    'restored_tables', v_restored_tables,
    'total_rows', v_total,
    'restored_at', now()
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.can_view_notification(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_mark_notifications_read(uuid[], boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_archive_old_audit_logs(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_run_data_health_check() TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_repair_data_health_issue(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_export_system_snapshot(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_prepare_pre_restore_snapshot(text, text, text, text, bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_execute_restore(text, jsonb, uuid, text) TO authenticated;

GRANT SELECT ON public.audit_logs_archive TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.backup_snapshots TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.system_error_logs TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. Publikasi Supabase Realtime untuk Tabel Fase 6 & Notifikasi
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  t text;
  rt_tables text[] := ARRAY[
    'notifications',
    'audit_logs',
    'backup_snapshots',
    'app_settings',
    'app_roles',
    'saved_signatures',
    'system_error_logs'
  ];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH t IN ARRAY rt_tables LOOP
      BEGIN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
      EXCEPTION WHEN duplicate_object THEN
        NULL;
      END;
    END LOOP;
  END IF;
END $$;

COMMIT;
