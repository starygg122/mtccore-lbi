-- ============================================================================
-- MTCCore LBI — Enable Supabase Realtime Publication & REPLICA IDENTITY FULL
-- untuk Notifikasi Real-Time, Laporan QR, WO, Shift Handover, & seluruh tabel
-- yang didengarkan oleh useRealtimeNotifications dan useRealtimeSync.
-- Idempoten & aman dijalankan berulang di Supabase SQL Editor.
-- ============================================================================

BEGIN;

-- 1. Pastikan REPLICA IDENTITY FULL pada tabel inti notifikasi & laporan
--    agar Supabase Realtime WALRUS dapat mengevaluasi RLS secara akurat
--    pada event INSERT, UPDATE (misal read_by berubah), maupun DELETE.
ALTER TABLE public.notifications REPLICA IDENTITY FULL;
ALTER TABLE public.machine_issue_reports REPLICA IDENTITY FULL;
ALTER TABLE public.work_orders REPLICA IDENTITY FULL;
ALTER TABLE public.shift_handovers REPLICA IDENTITY FULL;
ALTER TABLE public.activity_outstandings REPLICA IDENTITY FULL;

-- 2. Pastikan RLS SELECT policy pada public.notifications & machine_issue_reports aktif
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.machine_issue_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "notifications_select_auth" ON public.notifications;
CREATE POLICY "notifications_select_auth"
  ON public.notifications FOR SELECT TO authenticated
  USING (public.can_view_notification(target_audience));

DROP POLICY IF EXISTS "machine_issue_reports_select_auth" ON public.machine_issue_reports;
CREATE POLICY "machine_issue_reports_select_auth"
  ON public.machine_issue_reports FOR SELECT TO authenticated
  USING (public.is_authenticated_active());

-- 3. Daftarkan seluruh tabel notifikasi, laporan QR, & sinkronisasi lintas tab
--    ke publikasi `supabase_realtime` secara idempoten.
DO $$
DECLARE
  v_table text;
  v_tables text[] := ARRAY[
    'notifications',
    'machine_issue_reports',
    'work_orders',
    'work_order_parts',
    'digital_signatures',
    'activity_logs',
    'activity_outstandings',
    'shift_handovers',
    'shift_extend_overrides',
    'monitoring_log_details',
    'announcements',
    'asset_specs',
    'asset_categories',
    'asset_qr_print_logs',
    'technicians',
    'sparepart_categories',
    'sparepart_uom_conversions',
    'uom_units',
    'vendors',
    'tools_master',
    'tool_loans',
    'master_areas',
    'master_rooms',
    'master_activity_types',
    'pm_plans',
    'pm_histories',
    'pm_checklist_templates',
    'pm_schedule_revisions',
    'device_access_logs'
  ];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH v_table IN ARRAY v_tables LOOP
      IF EXISTS (
        SELECT 1
        FROM pg_tables
        WHERE schemaname = 'public'
          AND tablename = v_table
      ) AND NOT EXISTS (
        SELECT 1
        FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = v_table
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_table);
      END IF;
    END LOOP;
  END IF;
END $$;

COMMIT;
