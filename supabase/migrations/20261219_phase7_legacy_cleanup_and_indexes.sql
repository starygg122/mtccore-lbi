-- ============================================================================
-- MTCCore LBI — FASE 7: Migrasi Data Warisan, Indeks Performa Tinggi,
-- Pengamanan Legacy `app_users`, Grant `service_role` & RPC Audit Fase 7
-- Idempoten & aman dijalankan berulang di Supabase SQL Editor.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Grant Hak Akses `service_role` pada Skema Public (CLI / Migrasi Batch)
-- ----------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO service_role;

-- ----------------------------------------------------------------------------
-- 2. Indeks Komposit Performa Tinggi (Query Filter Tanggal, Shift, Status, FK)
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_monitoring_logs_date_shift_source
  ON public.monitoring_logs (log_date DESC, shift, source_type);

CREATE INDEX IF NOT EXISTS idx_monitoring_log_details_log_item_status
  ON public.monitoring_log_details (log_id, item_id, status_isian);

CREATE INDEX IF NOT EXISTS idx_work_orders_status_priority_created
  ON public.work_orders (status, priority, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_activity_logs_tanggal_shift_completion
  ON public.activity_logs (tanggal DESC, shift, completion_status);

CREATE INDEX IF NOT EXISTS idx_pm_histories_lokasi_tanggal_hasil
  ON public.pm_histories (lokasi, tanggal DESC, hasil);

CREATE INDEX IF NOT EXISTS idx_pm_plans_lokasi_frek_active
  ON public.pm_plans (lokasi, frekuensi, is_active);

CREATE INDEX IF NOT EXISTS idx_pr_items_sparepart_status
  ON public.purchase_request_items (sparepart_id, status);

CREATE INDEX IF NOT EXISTS idx_po_items_sparepart_status_terima
  ON public.purchase_order_items (sparepart_id, status_terima);

CREATE INDEX IF NOT EXISTS idx_ro_items_jenis_created
  ON public.receiving_order_items (jenis, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sparepart_tx_part_tanggal_type
  ON public.sparepart_transactions (sparepart_id, tanggal_transaksi DESC, tx_type);

CREATE INDEX IF NOT EXISTS idx_lbi_layout_items_area_layer_status
  ON public.lbi_layout_items (area_id, layer_key, status);

CREATE INDEX IF NOT EXISTS idx_audit_logs_modul_occurred
  ON public.audit_logs (modul, occurred_at DESC);

-- Pastikan id_mutasi unik bila terisi agar impor pergerakan stok tetap idempoten
CREATE UNIQUE INDEX IF NOT EXISTS uq_sparepart_transactions_id_mutasi
  ON public.sparepart_transactions (id_mutasi)
  WHERE id_mutasi IS NOT NULL AND id_mutasi <> '';

-- ----------------------------------------------------------------------------
-- 3. Pengamanan Tabel Legacy `public.app_users` (Tanpa Hapus Data Historis)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  pol record;
BEGIN
  IF to_regclass('public.app_users') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.app_users ENABLE ROW LEVEL SECURITY';

    FOR pol IN
      SELECT policyname
      FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'app_users'
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.app_users', pol.policyname);
    END LOOP;

    EXECUTE 'CREATE POLICY "app_users_super_admin_only" ON public.app_users FOR ALL TO authenticated USING (public.is_super_admin()) WITH CHECK (public.is_super_admin())';
    EXECUTE 'REVOKE ALL ON public.app_users FROM anon';
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 4. RPC Ringkasan Populasi Database & Audit Keamanan RLS Fase 7
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_phase7_migration_summary()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_counts jsonb;
  v_tables_no_rls jsonb;
  v_permissive_policies jsonb;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin / Super Admin yang dapat melihat ringkasan migrasi.';
  END IF;

  v_counts := jsonb_build_object(
    'users', (SELECT COUNT(*) FROM public.users),
    'app_roles', (SELECT COUNT(*) FROM public.app_roles),
    'app_settings', (SELECT COUNT(*) FROM public.app_settings),
    'shift_schedules', (SELECT COUNT(*) FROM public.shift_schedules),
    'monitoring_items', (SELECT COUNT(*) FROM public.monitoring_items),
    'monitoring_logs', (SELECT COUNT(*) FROM public.monitoring_logs),
    'monitoring_log_details', (SELECT COUNT(*) FROM public.monitoring_log_details),
    'master_assets', (SELECT COUNT(*) FROM public.master_assets),
    'asset_specs', (SELECT COUNT(*) FROM public.asset_specs),
    'asset_qr_print_logs', (SELECT COUNT(*) FROM public.asset_qr_print_logs),
    'technicians', (SELECT COUNT(*) FROM public.technicians),
    'master_spareparts', (SELECT COUNT(*) FROM public.master_spareparts),
    'sparepart_categories', (SELECT COUNT(*) FROM public.sparepart_categories),
    'uom_units', (SELECT COUNT(*) FROM public.uom_units),
    'vendors', (SELECT COUNT(*) FROM public.vendors),
    'tools_master', (SELECT COUNT(*) FROM public.tools_master),
    'machine_issue_reports', (SELECT COUNT(*) FROM public.machine_issue_reports),
    'work_orders', (SELECT COUNT(*) FROM public.work_orders),
    'work_order_parts', (SELECT COUNT(*) FROM public.work_order_parts),
    'activity_logs', (SELECT COUNT(*) FROM public.activity_logs),
    'shift_handovers', (SELECT COUNT(*) FROM public.shift_handovers),
    'pm_plans', (SELECT COUNT(*) FROM public.pm_plans),
    'pm_histories', (SELECT COUNT(*) FROM public.pm_histories),
    'pm_checklist_templates', (SELECT COUNT(*) FROM public.pm_checklist_templates),
    'pm_checklist_statuses', (SELECT COUNT(*) FROM public.pm_checklist_statuses),
    'pm_checklist_logs', (SELECT COUNT(*) FROM public.pm_checklist_logs),
    'pm_schedule_revisions', (SELECT COUNT(*) FROM public.pm_schedule_revisions),
    'pm_aliases', (SELECT COUNT(*) FROM public.pm_aliases),
    'pm_qr_monitors', (SELECT COUNT(*) FROM public.pm_qr_monitors),
    'purchase_requests', (SELECT COUNT(*) FROM public.purchase_requests),
    'purchase_request_items', (SELECT COUNT(*) FROM public.purchase_request_items),
    'purchase_orders', (SELECT COUNT(*) FROM public.purchase_orders),
    'purchase_order_items', (SELECT COUNT(*) FROM public.purchase_order_items),
    'receiving_orders', (SELECT COUNT(*) FROM public.receiving_orders),
    'receiving_order_items', (SELECT COUNT(*) FROM public.receiving_order_items),
    'material_requests', (SELECT COUNT(*) FROM public.material_requests),
    'material_request_items', (SELECT COUNT(*) FROM public.material_request_items),
    'sparepart_transactions', (SELECT COUNT(*) FROM public.sparepart_transactions),
    'lbi_areas', (SELECT COUNT(*) FROM public.lbi_areas),
    'lbi_cad_shapes', (SELECT COUNT(*) FROM public.lbi_cad_shapes),
    'lbi_room_labels', (SELECT COUNT(*) FROM public.lbi_room_labels),
    'lbi_master_specs', (SELECT COUNT(*) FROM public.lbi_master_specs),
    'lbi_layout_items', (SELECT COUNT(*) FROM public.lbi_layout_items),
    'notifications', (SELECT COUNT(*) FROM public.notifications),
    'audit_logs', (SELECT COUNT(*) FROM public.audit_logs),
    'system_error_logs', (SELECT COUNT(*) FROM public.system_error_logs)
  );

  SELECT COALESCE(jsonb_agg(t.tablename ORDER BY t.tablename), '[]'::jsonb)
  INTO v_tables_no_rls
  FROM pg_tables t
  WHERE t.schemaname = 'public'
    AND NOT t.rowsecurity;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'tablename', p.tablename,
        'policyname', p.policyname,
        'cmd', p.cmd
      )
      ORDER BY p.tablename, p.policyname
    ),
    '[]'::jsonb
  )
  INTO v_permissive_policies
  FROM pg_policies p
  WHERE p.schemaname = 'public'
    AND p.cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL')
    AND (
      trim(COALESCE(p.with_check, '')) = 'true'
      OR (p.cmd IN ('UPDATE', 'DELETE', 'ALL') AND trim(COALESCE(p.qual, '')) = 'true')
    );

  RETURN jsonb_build_object(
    'counts', v_counts,
    'rls_audit', jsonb_build_object(
      'tables_without_rls', v_tables_no_rls,
      'permissive_write_policies', v_permissive_policies
    ),
    'checked_at', now()
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_phase7_migration_summary() TO authenticated, service_role;

COMMIT;
