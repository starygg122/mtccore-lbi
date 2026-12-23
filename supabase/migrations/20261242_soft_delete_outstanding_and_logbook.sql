-- ============================================================================
-- MTCCore LBI — Soft Delete & Audit Log Penghapusan
-- Tabel: activity_outstandings, activity_logs, work_orders
-- ============================================================================

BEGIN;

-- 1. Tambah kolom soft delete (`deleted_at`, `deleted_by`) secara idempoten
ALTER TABLE public.activity_outstandings
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS deleted_by TEXT DEFAULT NULL;

ALTER TABLE public.activity_logs
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS deleted_by TEXT DEFAULT NULL;

ALTER TABLE public.work_orders
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS deleted_by TEXT DEFAULT NULL;

-- 2. Partial indexes untuk performa query aktif (`deleted_at IS NULL`) & arsip (`deleted_at IS NOT NULL`)
CREATE INDEX IF NOT EXISTS idx_activity_outstandings_active
  ON public.activity_outstandings (created_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_activity_outstandings_deleted
  ON public.activity_outstandings (deleted_at DESC)
  WHERE deleted_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_activity_logs_active
  ON public.activity_logs (created_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_activity_logs_deleted
  ON public.activity_logs (deleted_at DESC)
  WHERE deleted_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_work_orders_active
  ON public.work_orders (created_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_work_orders_deleted
  ON public.work_orders (deleted_at DESC)
  WHERE deleted_at IS NOT NULL;

-- 3. Pastikan RLS aktif & Policy UPDATE tersedia untuk `admin` dan `super_admin` (`public.is_admin_or_super()`)
ALTER TABLE public.activity_outstandings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_orders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "activity_outstandings_update_admin" ON public.activity_outstandings;
CREATE POLICY "activity_outstandings_update_admin"
  ON public.activity_outstandings
  FOR UPDATE TO authenticated
  USING (public.is_admin_or_super())
  WITH CHECK (public.is_admin_or_super());

DROP POLICY IF EXISTS "activity_logs_update_admin" ON public.activity_logs;
CREATE POLICY "activity_logs_update_admin"
  ON public.activity_logs
  FOR UPDATE TO authenticated
  USING (public.is_admin_or_super())
  WITH CHECK (public.is_admin_or_super());

DROP POLICY IF EXISTS "work_orders_update_admin" ON public.work_orders;
CREATE POLICY "work_orders_update_admin"
  ON public.work_orders
  FOR UPDATE TO authenticated
  USING (public.is_admin_or_super())
  WITH CHECK (public.is_admin_or_super());

-- 4. Guard RBAC & Automatic Audit Log Trigger untuk Soft Delete / Restore
CREATE OR REPLACE FUNCTION public.fn_guard_and_audit_soft_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_auth_uid uuid := auth.uid();
  v_actor_id uuid;
  v_actor_username text := 'system';
  v_actor_name text := 'system';
  v_record_code text := '';
  v_modul text := 'Maintenance';
  v_action text := '';
BEGIN
  -- Jalankan hanya jika kolom soft delete berubah
  IF OLD.deleted_at IS NOT DISTINCT FROM NEW.deleted_at
     AND OLD.deleted_by IS NOT DISTINCT FROM NEW.deleted_by THEN
    RETURN NEW;
  END IF;

  -- Validasi RBAC ketat untuk sesi authenticated (izinkan service_role/SQL editor saat auth.uid() IS NULL)
  IF v_auth_uid IS NOT NULL THEN
    IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
      IF NOT public.is_admin_or_super() THEN
        RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat melakukan soft delete.';
      END IF;
      v_action := 'SOFT_DELETE';
    ELSIF OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL THEN
      IF NOT public.is_super_admin() THEN
        RAISE EXCEPTION 'Akses ditolak: hanya Super Admin yang dapat memulihkan data terhapus.';
      END IF;
      v_action := 'RESTORE';
    ELSE
      IF NOT public.is_admin_or_super() THEN
        RAISE EXCEPTION 'Akses ditolak: tidak memiliki izin mengubah status hapus data.';
      END IF;
      v_action := 'SOFT_DELETE_UPDATE';
    END IF;

    SELECT id, username, full_name
    INTO v_actor_id, v_actor_username, v_actor_name
    FROM public.users
    WHERE auth_user_id = v_auth_uid
    LIMIT 1;
  ELSE
    v_action := CASE
      WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN 'SOFT_DELETE'
      WHEN OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL THEN 'RESTORE'
      ELSE 'SOFT_DELETE_UPDATE'
    END;
  END IF;

  -- Isi deleted_by otomatis jika kosong saat soft delete
  IF NEW.deleted_at IS NOT NULL AND (NEW.deleted_by IS NULL OR btrim(NEW.deleted_by) = '') THEN
    NEW.deleted_by := COALESCE(NULLIF(v_actor_name, ''), NULLIF(v_actor_username, ''), 'admin');
  END IF;

  IF NEW.deleted_at IS NULL THEN
    NEW.deleted_by := NULL;
  END IF;

  -- Tentukan label modul & kode catatan
  IF TG_TABLE_NAME = 'activity_outstandings' THEN
    v_modul := 'Outstanding Activity';
    v_record_code := COALESCE(to_jsonb(NEW)->>'outstanding_code', NEW.id::text);
  ELSIF TG_TABLE_NAME = 'activity_logs' THEN
    v_modul := 'History Logbook';
    v_record_code := COALESCE(to_jsonb(NEW)->>'activity_code', NEW.id::text);
  ELSIF TG_TABLE_NAME = 'work_orders' THEN
    v_modul := 'Work Order';
    v_record_code := COALESCE(to_jsonb(NEW)->>'wo_number', NEW.id::text);
  END IF;

  -- Catat otomatis ke public.audit_logs
  INSERT INTO public.audit_logs (
    occurred_at,
    user_id,
    username,
    aksi,
    modul,
    table_name,
    record_id,
    detail,
    old_data,
    new_data
  ) VALUES (
    now(),
    v_actor_id,
    COALESCE(NULLIF(v_actor_username, ''), 'system'),
    v_action,
    v_modul,
    TG_TABLE_NAME,
    NEW.id::text,
    CASE
      WHEN v_action = 'SOFT_DELETE' THEN format('Soft delete %s (%s) oleh %s', v_modul, v_record_code, COALESCE(NEW.deleted_by, v_actor_username))
      WHEN v_action = 'RESTORE' THEN format('Pulihkan %s (%s) oleh %s', v_modul, v_record_code, COALESCE(v_actor_name, v_actor_username))
      ELSE format('Perubahan status hapus %s (%s)', v_modul, v_record_code)
    END,
    jsonb_build_object('deleted_at', OLD.deleted_at, 'deleted_by', OLD.deleted_by),
    jsonb_build_object('deleted_at', NEW.deleted_at, 'deleted_by', NEW.deleted_by)
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_soft_delete_activity_outstandings ON public.activity_outstandings;
CREATE TRIGGER trg_guard_soft_delete_activity_outstandings
  BEFORE UPDATE ON public.activity_outstandings
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_guard_and_audit_soft_delete();

DROP TRIGGER IF EXISTS trg_guard_soft_delete_activity_logs ON public.activity_logs;
CREATE TRIGGER trg_guard_soft_delete_activity_logs
  BEFORE UPDATE ON public.activity_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_guard_and_audit_soft_delete();

DROP TRIGGER IF EXISTS trg_guard_soft_delete_work_orders ON public.work_orders;
CREATE TRIGGER trg_guard_soft_delete_work_orders
  BEFORE UPDATE ON public.work_orders
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_guard_and_audit_soft_delete();

-- 5. Sinkronisasi RPC Terkait agar Abaikan Baris yang Sudah Soft-Deleted (`deleted_at IS NULL`)

-- 5A. `rpc_sync_missed_outstandings`: Jangan beri penalti KPI `MISSED` pada item yang sudah di-soft delete
CREATE OR REPLACE FUNCTION public.rpc_sync_missed_outstandings()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_wib_now timestamp := now() AT TIME ZONE 'Asia/Jakarta';
  v_rule record;
  v_work_end_ts timestamp;
  v_out record;
  v_wo record;
  v_tech_ids uuid[];
  v_t record;
  v_cnt integer;
  v_marked_act integer := 0;
  v_marked_wo integer := 0;
BEGIN
  IF NOT public.is_authenticated_active() THEN
    RETURN jsonb_build_object('marked_activity', 0, 'marked_wo', 0);
  END IF;

  -- 1. Activity Outstandings aktif (`deleted_at IS NULL`) yang spesifik ditugaskan ke Shift 1/2/3
  FOR v_out IN
    SELECT *
    FROM public.activity_outstandings
    WHERE deleted_at IS NULL
      AND status = 'Open'
      AND target_shift IN (1, 2, 3)
      AND target_operational_date IS NOT NULL
      AND escalation_status IN ('NONE', 'HANDOVER_NEXT', 'RESCHEDULED')
      AND kpi_excused_flag = false
      AND kpi_penalty_flag = false
  LOOP
    SELECT work_start, work_end INTO v_rule
    FROM public.shift_rules_config
    WHERE shift_code = ('SHIFT_' || v_out.target_shift)
    LIMIT 1;

    IF v_rule.work_end IS NULL THEN CONTINUE; END IF;

    v_work_end_ts := v_out.target_operational_date::timestamp + v_rule.work_end
      + CASE WHEN v_rule.work_end <= v_rule.work_start THEN interval '1 day' ELSE interval '0 day' END;

    IF v_wib_now > v_work_end_ts THEN
      UPDATE public.activity_outstandings
      SET escalation_status = 'MISSED',
          kpi_penalty_flag = true,
          missed_at = now(),
          updated_at = now()
      WHERE id = v_out.id
        AND deleted_at IS NULL
        AND status = 'Open'
        AND escalation_status IN ('NONE', 'HANDOVER_NEXT', 'RESCHEDULED');

      v_cnt := 0;
      SELECT technician_ids INTO v_tech_ids
      FROM public.shift_active_sessions
      WHERE operational_date = v_out.target_operational_date
        AND shift_code = ('SHIFT_' || v_out.target_shift)
      LIMIT 1;

      IF v_tech_ids IS NOT NULL AND array_length(v_tech_ids, 1) > 0 THEN
        FOR v_t IN SELECT id, user_id, nama FROM public.technicians WHERE id = ANY(v_tech_ids) LOOP
          INSERT INTO public.technician_kpi_events (
            item_type, item_id, item_code, operational_date, shift,
            technician_id, user_id, technician_name,
            event_type, kpi_penalty_flag, kpi_score_delta, reason
          ) VALUES (
            'ACTIVITY', v_out.id, v_out.outstanding_code, v_out.target_operational_date, v_out.target_shift,
            v_t.id, v_t.user_id, v_t.nama,
            'MISSED', true, -10, format('Melewati batas waktu Shift %s tanpa keterangan/penyelesaian', v_out.target_shift)
          ) ON CONFLICT DO NOTHING;
          v_cnt := v_cnt + 1;
        END LOOP;
      END IF;

      IF v_cnt = 0 THEN
        FOR v_t IN SELECT id, user_id, nama FROM public.technicians WHERE is_active = true AND shift_default = v_out.target_shift LOOP
          INSERT INTO public.technician_kpi_events (
            item_type, item_id, item_code, operational_date, shift,
            technician_id, user_id, technician_name,
            event_type, kpi_penalty_flag, kpi_score_delta, reason
          ) VALUES (
            'ACTIVITY', v_out.id, v_out.outstanding_code, v_out.target_operational_date, v_out.target_shift,
            v_t.id, v_t.user_id, v_t.nama,
            'MISSED', true, -10, format('Melewati batas waktu Shift %s tanpa keterangan/penyelesaian', v_out.target_shift)
          ) ON CONFLICT DO NOTHING;
          v_cnt := v_cnt + 1;
        END LOOP;
      END IF;

      IF v_cnt = 0 THEN
        INSERT INTO public.technician_kpi_events (
          item_type, item_id, item_code, operational_date, shift,
          technician_id, user_id, technician_name,
          event_type, kpi_penalty_flag, kpi_score_delta, reason
        ) VALUES (
          'ACTIVITY', v_out.id, v_out.outstanding_code, v_out.target_operational_date, v_out.target_shift,
          NULL, NULL, format('Tim Shift %s', v_out.target_shift),
          'MISSED', true, -10, format('Melewati batas waktu Shift %s tanpa keterangan/penyelesaian', v_out.target_shift)
        ) ON CONFLICT DO NOTHING;
      END IF;

      v_marked_act := v_marked_act + 1;
    END IF;
  END LOOP;

  -- 2. Work Orders Outstanding aktif (`deleted_at IS NULL`) yang spesifik ditugaskan ke Shift 1/2/3
  FOR v_wo IN
    SELECT *
    FROM public.work_orders
    WHERE deleted_at IS NULL
      AND status IN ('Approval', 'Open', 'In Progress', 'Waiting Part', 'Kurang TTD')
      AND target_shift IN (1, 2, 3)
      AND target_operational_date IS NOT NULL
      AND escalation_status IN ('NONE', 'HANDOVER_NEXT', 'RESCHEDULED')
      AND kpi_excused_flag = false
      AND kpi_penalty_flag = false
  LOOP
    SELECT work_start, work_end INTO v_rule
    FROM public.shift_rules_config
    WHERE shift_code = ('SHIFT_' || v_wo.target_shift)
    LIMIT 1;

    IF v_rule.work_end IS NULL THEN CONTINUE; END IF;

    v_work_end_ts := v_wo.target_operational_date::timestamp + v_rule.work_end
      + CASE WHEN v_rule.work_end <= v_rule.work_start THEN interval '1 day' ELSE interval '0 day' END;

    IF v_wib_now > v_work_end_ts THEN
      UPDATE public.work_orders
      SET escalation_status = 'MISSED',
          kpi_penalty_flag = true,
          missed_at = now(),
          updated_at = now()
      WHERE id = v_wo.id
        AND deleted_at IS NULL
        AND status IN ('Approval', 'Open', 'In Progress', 'Waiting Part', 'Kurang TTD')
        AND escalation_status IN ('NONE', 'HANDOVER_NEXT', 'RESCHEDULED');

      v_cnt := 0;
      SELECT technician_ids INTO v_tech_ids
      FROM public.shift_active_sessions
      WHERE operational_date = v_wo.target_operational_date
        AND shift_code = ('SHIFT_' || v_wo.target_shift)
      LIMIT 1;

      IF v_tech_ids IS NOT NULL AND array_length(v_tech_ids, 1) > 0 THEN
        FOR v_t IN SELECT id, user_id, nama FROM public.technicians WHERE id = ANY(v_tech_ids) LOOP
          INSERT INTO public.technician_kpi_events (
            item_type, item_id, item_code, operational_date, shift,
            technician_id, user_id, technician_name,
            event_type, kpi_penalty_flag, kpi_score_delta, reason
          ) VALUES (
            'WO', v_wo.id, v_wo.wo_number, v_wo.target_operational_date, v_wo.target_shift,
            v_t.id, v_t.user_id, v_t.nama,
            'MISSED', true, -10, format('WO melewati batas waktu Shift %s tanpa keterangan/penyelesaian', v_wo.target_shift)
          ) ON CONFLICT DO NOTHING;
          v_cnt := v_cnt + 1;
        END LOOP;
      ELSIF v_wo.assigned_technician_id IS NOT NULL THEN
        FOR v_t IN SELECT id, full_name FROM public.users WHERE id = v_wo.assigned_technician_id LOOP
          INSERT INTO public.technician_kpi_events (
            item_type, item_id, item_code, operational_date, shift,
            technician_id, user_id, technician_name,
            event_type, kpi_penalty_flag, kpi_score_delta, reason
          ) VALUES (
            'WO', v_wo.id, v_wo.wo_number, v_wo.target_operational_date, v_wo.target_shift,
            (SELECT id FROM public.technicians WHERE user_id = v_t.id LIMIT 1),
            v_t.id, v_t.full_name,
            'MISSED', true, -10, format('WO melewati batas waktu Shift %s tanpa keterangan/penyelesaian', v_wo.target_shift)
          ) ON CONFLICT DO NOTHING;
          v_cnt := v_cnt + 1;
        END LOOP;
      END IF;

      IF v_cnt = 0 THEN
        INSERT INTO public.technician_kpi_events (
          item_type, item_id, item_code, operational_date, shift,
          technician_id, user_id, technician_name,
          event_type, kpi_penalty_flag, kpi_score_delta, reason
        ) VALUES (
          'WO', v_wo.id, v_wo.wo_number, v_wo.target_operational_date, v_wo.target_shift,
          NULL, NULL, format('Tim Shift %s', v_wo.target_shift),
          'MISSED', true, -10, format('WO melewati batas waktu Shift %s tanpa keterangan/penyelesaian', v_wo.target_shift)
        ) ON CONFLICT DO NOTHING;
      END IF;

      v_marked_wo := v_marked_wo + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('marked_activity', v_marked_act, 'marked_wo', v_marked_wo);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_sync_missed_outstandings() TO authenticated;

-- 5B. `rpc_get_shift_drafts`: Abaikan draft `activity_logs` & `work_orders` yang sudah di-soft delete
CREATE OR REPLACE FUNCTION public.rpc_get_shift_drafts(
  p_shift_code text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_mon jsonb;
  v_act jsonb;
  v_pm jsonb;
  v_wo jsonb;
  v_new_pr jsonb;
BEGIN
  IF NOT public.is_authenticated_active() THEN
    RETURN '[]'::jsonb;
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', id,
    'module', 'monitoring',
    'title', format('Monitoring Suhu & Energi (%s)', to_char(COALESCE(operational_date, log_date), 'DD/MM/YYYY')),
    'operational_date', COALESCE(operational_date, log_date),
    'shift_code', COALESCE(shift_code, 'SHIFT_' || shift),
    'draft_payload', COALESCE(draft_payload, '{}'::jsonb),
    'updated_at', submitted_at
  ) ORDER BY COALESCE(operational_date, log_date) DESC), '[]'::jsonb)
  INTO v_mon
  FROM public.monitoring_logs
  WHERE status = 'DRAFT'
    AND COALESCE(shift_code, 'SHIFT_' || shift) = p_shift_code;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', id,
    'module', 'activity',
    'title', format('Activity Log %s (%s)', COALESCE(activity_code, no_log::text), to_char(COALESCE(operational_date, tanggal), 'DD/MM/YYYY')),
    'operational_date', COALESCE(operational_date, tanggal),
    'shift_code', COALESCE(shift_code, 'SHIFT_' || shift),
    'draft_payload', COALESCE(draft_payload, '{}'::jsonb),
    'updated_at', updated_at
  ) ORDER BY COALESCE(operational_date, tanggal) DESC), '[]'::jsonb)
  INTO v_act
  FROM public.activity_logs
  WHERE deleted_at IS NULL
    AND status = 'DRAFT'
    AND COALESCE(shift_code, 'SHIFT_' || shift) = p_shift_code;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', id,
    'module', 'pm',
    'title', format('Checksheet PM %s (%s)', mesin, to_char(COALESCE(operational_date, tanggal), 'DD/MM/YYYY')),
    'operational_date', COALESCE(operational_date, tanggal),
    'shift_code', COALESCE(shift_code, 'SHIFT_' || COALESCE(shift, 1)),
    'draft_payload', COALESCE(draft_payload, '{}'::jsonb),
    'updated_at', created_at
  ) ORDER BY COALESCE(operational_date, tanggal) DESC), '[]'::jsonb)
  INTO v_pm
  FROM public.pm_histories
  WHERE status = 'DRAFT'
    AND COALESCE(shift_code, 'SHIFT_' || COALESCE(shift, 1)) = p_shift_code;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', id,
    'module', 'wo',
    'title', format('Work Order %s', wo_number),
    'operational_date', COALESCE(operational_date, (created_at AT TIME ZONE 'Asia/Jakarta')::date),
    'shift_code', COALESCE(shift_code, p_shift_code),
    'draft_payload', COALESCE(draft_payload, '{}'::jsonb),
    'updated_at', updated_at
  ) ORDER BY updated_at DESC), '[]'::jsonb)
  INTO v_wo
  FROM public.work_orders
  WHERE deleted_at IS NULL
    AND status = 'DRAFT'
    AND shift_code = p_shift_code;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', id,
    'module', 'new_item_pr',
    'title', format('Permintaan Barang Baru %s (%s)', request_code, COALESCE(NULLIF(technician_name, ''), 'Teknisi')),
    'operational_date', COALESCE(operational_date, request_date),
    'shift_code', COALESCE(shift_code, 'SHIFT_' || shift),
    'draft_payload', COALESCE(draft_payload, '{}'::jsonb),
    'updated_at', updated_at
  ) ORDER BY updated_at DESC), '[]'::jsonb)
  INTO v_new_pr
  FROM public.new_item_purchase_requests
  WHERE status = 'DRAFT'
    AND COALESCE(shift_code, 'SHIFT_' || shift) = p_shift_code;

  RETURN COALESCE(v_mon, '[]'::jsonb)
    || COALESCE(v_act, '[]'::jsonb)
    || COALESCE(v_pm, '[]'::jsonb)
    || COALESCE(v_wo, '[]'::jsonb)
    || COALESCE(v_new_pr, '[]'::jsonb);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_get_shift_drafts(text) TO authenticated;

-- 5C. `rpc_get_public_machine_card`: Abaikan WO & Activity Logbook yang sudah di-soft delete
CREATE OR REPLACE FUNCTION public.rpc_get_public_machine_card(
  p_asset_code text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean_code text := trim(COALESCE(p_asset_code, ''));
  v_asset record;
  v_spec jsonb := '{}'::jsonb;
  v_now_wib timestamp := now() AT TIME ZONE 'Asia/Jakarta';
  v_month_start date := date_trunc('month', now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_30d_ago timestamptz := now() - interval '30 days';

  v_active_wo_count integer := 0;
  v_active_report_count integer := 0;
  v_issues_30d integer := 0;
  v_avg_repair_minutes integer := NULL;
  v_downtime_month_minutes integer := 0;

  v_pm_total integer := 0;
  v_pm_normal integer := 0;
  v_pm_ng integer := 0;
  v_last_pm_date date := NULL;
  v_pm_plans jsonb := '[]'::jsonb;
  v_pm_histories jsonb := '[]'::jsonb;
  v_activities jsonb := '[]'::jsonb;
BEGIN
  IF v_clean_code = '' THEN
    RETURN jsonb_build_object('found', false, 'error', 'Kode mesin kosong.');
  END IF;

  SELECT
    a.id,
    a.asset_code,
    COALESCE(a.system_code, '') AS system_code,
    a.asset_name,
    COALESCE(a.facility, 'LBI 1') AS facility,
    COALESCE(a.lokasi, '') AS lokasi,
    COALESCE(a.gedung_area, '') AS gedung_area,
    COALESCE(a.divisi, '') AS divisi,
    COALESCE(a.category, '') AS category,
    COALESCE(a.status, 'Operasional') AS status,
    COALESCE(a.area_proses, '') AS area_proses,
    COALESCE(a.id_equipment, '') AS id_equipment,
    COALESCE(a.ikut_pm, true) AS ikut_pm,
    COALESCE(a.catatan_pm, '') AS catatan_pm,
    COALESCE(mr.room_code, a.room_code, '') AS room_code,
    COALESCE(mr.room_name, a.area_proses, '') AS room_name,
    COALESCE(a.physical_position, '') AS physical_position,
    a.updated_at
  INTO v_asset
  FROM public.master_assets a
  LEFT JOIN public.master_rooms mr ON mr.id = a.room_id
  WHERE COALESCE(a.status, 'Active') <> 'Disposed'
    AND (
      upper(trim(a.asset_code)) = upper(v_clean_code)
      OR upper(trim(COALESCE(a.legacy_machine_id, ''))) = upper(v_clean_code)
      OR upper(trim(COALESCE(a.id_equipment, ''))) = upper(v_clean_code)
      OR a.id::text = v_clean_code
    )
  ORDER BY
    CASE WHEN upper(trim(a.asset_code)) = upper(v_clean_code) THEN 0 ELSE 1 END
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'found', false,
      'error', format('Mesin dengan kode "%s" tidak ditemukan atau berstatus Disposed.', v_clean_code)
    );
  END IF;

  SELECT COALESCE(
    jsonb_build_object(
      'kritikalitas', COALESCE(s.kritikalitas, 'Medium'),
      'merk', COALESCE(s.merk, ''),
      'model', COALESCE(s.model, ''),
      'no_seri', COALESCE(s.no_seri, ''),
      'tahun', COALESCE(s.tahun, ''),
      'kapasitas', COALESCE(s.kapasitas, ''),
      'daya', COALESCE(s.daya, ''),
      'tegangan', COALESCE(s.tegangan, ''),
      'vendor', COALESCE(s.vendor, ''),
      'tgl_instalasi', s.tgl_instalasi,
      'manual_url', COALESCE(s.manual_url, ''),
      'spek_lain', COALESCE(s.spek_lain, ''),
      'catatan', COALESCE(s.catatan, ''),
      'komponen_utama', COALESCE(s.komponen_utama, ''),
      'foto_url', COALESCE(s.foto_url, '')
    ),
    '{}'::jsonb
  )
  INTO v_spec
  FROM public.asset_specs s
  WHERE s.asset_id = v_asset.id
  LIMIT 1;

  SELECT COUNT(*)::integer
  INTO v_active_wo_count
  FROM public.work_orders wo
  WHERE wo.deleted_at IS NULL
    AND wo.asset_id = v_asset.id
    AND wo.status IN ('Approval', 'Open', 'In Progress', 'Waiting Part', 'Kurang TTD', 'SUBMITTED');

  SELECT COUNT(*)::integer
  INTO v_active_report_count
  FROM public.machine_issue_reports r
  WHERE (
      r.asset_id = v_asset.id
      OR upper(trim(r.id_mesin)) = upper(trim(v_asset.asset_code))
    )
    AND r.status = 'Baru'
    AND r.work_order_id IS NULL;

  SELECT (
    (
      SELECT COUNT(*)::integer
      FROM public.machine_issue_reports r
      WHERE (
          r.asset_id = v_asset.id
          OR upper(trim(r.id_mesin)) = upper(trim(v_asset.asset_code))
        )
        AND r.reported_at >= v_30d_ago
    )
    +
    (
      SELECT COUNT(*)::integer
      FROM public.work_orders wo
      WHERE wo.deleted_at IS NULL
        AND wo.asset_id = v_asset.id
        AND wo.laporan_id IS NULL
        AND wo.status <> 'Cancelled'
        AND wo.created_at >= v_30d_ago
    )
  )
  INTO v_issues_30d;

  SELECT ROUND(AVG(dur))::integer
  INTO v_avg_repair_minutes
  FROM (
    SELECT
      CASE
        WHEN COALESCE(wo.menit_kerja, 0) > 0 THEN wo.menit_kerja
        WHEN COALESCE(wo.downtime_minutes, 0) > 0 THEN wo.downtime_minutes
        ELSE NULL
      END AS dur
    FROM public.work_orders wo
    WHERE wo.deleted_at IS NULL
      AND wo.asset_id = v_asset.id
      AND wo.status IN ('Done', 'Verified')
    UNION ALL
    SELECT
      CASE
        WHEN COALESCE(al.durasi_menit, 0) > 0 THEN al.durasi_menit
        ELSE NULL
      END AS dur
    FROM public.activity_logs al
    WHERE al.deleted_at IS NULL
      AND al.asset_id = v_asset.id
      AND al.status = 'Selesai'
      AND al.work_order_id IS NULL
  ) t
  WHERE dur IS NOT NULL;

  SELECT COALESCE(SUM(COALESCE(wo.downtime_minutes, 0)), 0)::integer
  INTO v_downtime_month_minutes
  FROM public.work_orders wo
  WHERE wo.deleted_at IS NULL
    AND wo.asset_id = v_asset.id
    AND wo.status <> 'Cancelled'
    AND (wo.created_at AT TIME ZONE 'Asia/Jakarta')::date >= v_month_start;

  SELECT
    COUNT(*)::integer,
    COUNT(*) FILTER (WHERE h.hasil = 'Normal')::integer,
    COUNT(*) FILTER (WHERE h.hasil <> 'Normal')::integer,
    MAX(h.tanggal)
  INTO v_pm_total, v_pm_normal, v_pm_ng, v_last_pm_date
  FROM public.pm_histories h
  WHERE h.asset_id = v_asset.id
     OR (h.asset_id IS NULL AND lower(trim(h.mesin)) = lower(trim(v_asset.asset_name)));

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'plan_code', p.plan_code,
        'frekuensi', p.frekuensi,
        'hari_pelaksanaan', COALESCE(p.hari_pelaksanaan, ''),
        'catatan', COALESCE(p.catatan, '')
      )
      ORDER BY p.frekuensi, p.plan_code
    ),
    '[]'::jsonb
  )
  INTO v_pm_plans
  FROM public.pm_plans p
  WHERE p.is_active = true
    AND (
      p.asset_id = v_asset.id
      OR (p.asset_id IS NULL AND lower(trim(p.mesin)) = lower(trim(v_asset.asset_name)))
    );

  SELECT COALESCE(
    jsonb_agg(row_obj ORDER BY tanggal DESC, created_at DESC),
    '[]'::jsonb
  )
  INTO v_pm_histories
  FROM (
    SELECT
      h.tanggal,
      h.created_at,
      jsonb_build_object(
        'id', h.id,
        'history_code', h.history_code,
        'tanggal', h.tanggal,
        'shift', h.shift,
        'frekuensi', COALESCE(h.frekuensi, 'Bulanan'),
        'hasil', COALESCE(h.hasil, 'Normal'),
        'teknisi', trim(BOTH ', ' FROM concat_ws(', ', NULLIF(trim(h.teknisi_1), ''), NULLIF(trim(h.teknisi_2), ''), NULLIF(trim(h.teknisi_3), ''))),
        'catatan', COALESCE(h.catatan, ''),
        'no_wo', COALESCE(h.no_wo, '')
      ) AS row_obj
    FROM public.pm_histories h
    WHERE h.asset_id = v_asset.id
       OR (h.asset_id IS NULL AND lower(trim(h.mesin)) = lower(trim(v_asset.asset_name)))
    ORDER BY h.tanggal DESC, h.created_at DESC
    LIMIT 100
  ) pm_sub;

  SELECT COALESCE(
    jsonb_agg(item_obj ORDER BY sort_ts DESC),
    '[]'::jsonb
  )
  INTO v_activities
  FROM (
    (
      SELECT
        r.reported_at AS sort_ts,
        jsonb_build_object(
          'id', 'rep-' || r.id::text,
          'category', 'kerusakan',
          'category_label', 'Kerusakan',
          'code', r.report_code,
          'title', COALESCE(NULLIF(trim(r.status_mesin), ''), 'Laporan Kendala') || ' — ' || left(COALESCE(r.deskripsi, ''), 120),
          'notes', COALESCE(r.deskripsi, ''),
          'status', r.status,
          'date', to_char(r.reported_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD'),
          'time', to_char(r.reported_at AT TIME ZONE 'Asia/Jakarta', 'HH24:MI'),
          'actor', trim(r.nama_pelapor || CASE WHEN COALESCE(r.departemen, '') <> '' THEN ' (' || r.departemen || ')' ELSE '' END),
          'duration_minutes', NULL
        ) AS item_obj
      FROM public.machine_issue_reports r
      WHERE r.asset_id = v_asset.id
         OR upper(trim(r.id_mesin)) = upper(trim(v_asset.asset_code))
      ORDER BY r.reported_at DESC
      LIMIT 40
    )
    UNION ALL
    (
      SELECT
        wo.created_at AS sort_ts,
        jsonb_build_object(
          'id', 'wo-' || wo.id::text,
          'category', 'work_order',
          'category_label', 'Work Order',
          'code', wo.wo_number,
          'title', left(COALESCE(NULLIF(trim(wo.problem_description), ''), 'Work Order Perbaikan'), 140),
          'notes', COALESCE(NULLIF(trim(wo.action_taken), ''), NULLIF(trim(wo.penyebab), ''), COALESCE(wo.problem_description, '')),
          'status', wo.status,
          'date', to_char(wo.created_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD'),
          'time', to_char(wo.created_at AT TIME ZONE 'Asia/Jakarta', 'HH24:MI'),
          'actor', COALESCE(NULLIF(trim(wo.execution_team), ''), NULLIF(trim(wo.departemen), ''), ''),
          'duration_minutes', CASE WHEN COALESCE(wo.menit_kerja, 0) > 0 THEN wo.menit_kerja WHEN COALESCE(wo.downtime_minutes, 0) > 0 THEN wo.downtime_minutes ELSE NULL END
        ) AS item_obj
      FROM public.work_orders wo
      WHERE wo.deleted_at IS NULL
        AND wo.asset_id = v_asset.id
      ORDER BY wo.created_at DESC
      LIMIT 40
    )
    UNION ALL
    (
      SELECT
        h.created_at AS sort_ts,
        jsonb_build_object(
          'id', 'pm-' || h.id::text,
          'category', 'pm',
          'category_label', 'PM',
          'code', h.history_code,
          'title', 'Preventive Maintenance (' || COALESCE(h.frekuensi, 'Bulanan') || ')',
          'notes', COALESCE(NULLIF(trim(h.catatan), ''), 'Pelaksanaan PM rutin — hasil: ' || COALESCE(h.hasil, 'Normal')),
          'status', CASE WHEN h.hasil = 'Normal' THEN 'Done' ELSE h.hasil END,
          'date', to_char(h.tanggal, 'YYYY-MM-DD'),
          'time', 'Shift ' || h.shift::text,
          'actor', trim(BOTH ', ' FROM concat_ws(', ', NULLIF(trim(h.teknisi_1), ''), NULLIF(trim(h.teknisi_2), ''), NULLIF(trim(h.teknisi_3), ''))),
          'duration_minutes', NULL
        ) AS item_obj
      FROM public.pm_histories h
      WHERE h.asset_id = v_asset.id
         OR (h.asset_id IS NULL AND lower(trim(h.mesin)) = lower(trim(v_asset.asset_name)))
      ORDER BY h.tanggal DESC, h.created_at DESC
      LIMIT 40
    )
    UNION ALL
    (
      SELECT
        al.created_at AS sort_ts,
        jsonb_build_object(
          'id', 'log-' || al.id::text,
          'category', 'logbook',
          'category_label', 'Logbook',
          'code', COALESCE(NULLIF(trim(al.activity_code), ''), 'LOG-' || lpad(al.no_log::text, 4, '0')),
          'title', COALESCE(NULLIF(trim(al.jenis_pekerjaan), ''), 'Aktivitas MTC') ||
                   CASE WHEN NULLIF(trim(al.problems), '') IS NOT NULL THEN ' — ' || left(trim(al.problems), 110) ELSE '' END,
          'notes', COALESCE(NULLIF(trim(al.do_action), ''), NULLIF(trim(al.cara_penanganan), ''), COALESCE(al.problems, '')),
          'status', CASE WHEN al.status = 'Selesai' THEN 'Done' ELSE al.status END,
          'date', to_char(al.tanggal, 'YYYY-MM-DD'),
          'time', 'Shift ' || al.shift::text,
          'actor', COALESCE(NULLIF(trim(al.pic_names), ''), COALESCE(al.created_by_name, '')),
          'duration_minutes', CASE WHEN COALESCE(al.durasi_menit, 0) > 0 THEN al.durasi_menit ELSE NULL END
        ) AS item_obj
      FROM public.activity_logs al
      WHERE al.deleted_at IS NULL
        AND (
          al.asset_id = v_asset.id
          OR (al.asset_id IS NULL AND upper(trim(al.id_mesin)) = upper(trim(v_asset.asset_code)))
        )
      ORDER BY al.tanggal DESC, al.created_at DESC
      LIMIT 40
    )
  ) combined
  LIMIT 120;

  RETURN jsonb_build_object(
    'found', true,
    'synced_at', to_char(v_now_wib, 'YYYY-MM-DD HH24:MI'),
    'asset', jsonb_build_object(
      'id', v_asset.id,
      'asset_code', v_asset.asset_code,
      'system_code', v_asset.system_code,
      'asset_name', v_asset.asset_name,
      'facility', v_asset.facility,
      'lokasi', v_asset.lokasi,
      'gedung_area', v_asset.gedung_area,
      'divisi', v_asset.divisi,
      'category', v_asset.category,
      'status', v_asset.status,
      'area_proses', v_asset.area_proses,
      'id_equipment', v_asset.id_equipment,
      'ikut_pm', v_asset.ikut_pm,
      'catatan_pm', v_asset.catatan_pm,
      'room_code', v_asset.room_code,
      'room_name', v_asset.room_name,
      'physical_position', v_asset.physical_position
    ),
    'spec', v_spec,
    'metrics', jsonb_build_object(
      'active_jobs', v_active_wo_count + v_active_report_count,
      'active_wo_count', v_active_wo_count,
      'active_report_count', v_active_report_count,
      'issues_30d', v_issues_30d,
      'avg_repair_minutes', v_avg_repair_minutes,
      'downtime_month_minutes', v_downtime_month_minutes
    ),
    'pm_summary', jsonb_build_object(
      'total_count', v_pm_total,
      'normal_count', v_pm_normal,
      'ng_count', v_pm_ng,
      'last_pm_date', v_last_pm_date,
      'active_plans', v_pm_plans
    ),
    'pm_histories', v_pm_histories,
    'activities', v_activities
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_get_public_machine_card(text) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
