-- ============================================================================
-- MTCCore LBI — MIGRATION:
-- 1. Sinkronisasi Jam Shift (Section 1) vs Jam Pengisian Menu (Section 2)
-- 2. Sinkronisasi Outstanding Activity & Outstanding WO (Target Shift 0..3)
-- 3. Backfill ST-0001 ("trafo meledak") & Activity Temporary ke activity_outstandings
-- 4. Mekanisme Eskalasi (Oper Shift / Reschedule Admin) & KPI Teknisi (Missed vs Excused)
-- Idempoten & aman dijalankan berulang.
-- ============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. PERBAIKAN TRIGGER SINKRONISASI JAM SHIFT & DUKUNGAN EXTEND PER MODUL
-- ----------------------------------------------------------------------------
-- Trigger lama menimpa `module_windows` setiap kali `shift_rules_config` diubah.
-- Perbaikan: Section 1 (Jam Shift) hanya menyinkronkan `label`, `start_time`, dan `end_time`
-- ke `shift_schedules` tanpa menimpa pengaturan khusus `module_windows` di Section 2.
CREATE OR REPLACE FUNCTION public.fn_sync_shift_rules_to_legacy_schedules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_shift_no integer;
BEGIN
  v_shift_no := CASE NEW.shift_code
    WHEN 'SHIFT_1' THEN 1
    WHEN 'SHIFT_2' THEN 2
    WHEN 'SHIFT_3' THEN 3
    ELSE 1
  END;

  UPDATE public.shift_schedules
  SET label = NEW.shift_name,
      start_time = NEW.work_start,
      end_time = NEW.work_end,
      updated_at = now()
  WHERE shift = v_shift_no;

  RETURN NEW;
END;
$$;

-- Pastikan trigger `fn_shift_schedule_auto_deadline` juga mempertahankan key `extend_minutes` di dalam `module_windows`
CREATE OR REPLACE FUNCTION public.fn_shift_schedule_auto_deadline()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_end_time time;
  v_edit_min integer;
  v_start_hhmm text;
  v_end_hhmm text;
BEGIN
  v_edit_min := GREATEST(0, LEAST(360, COALESCE(NEW.edit_window_minutes, 15)));
  NEW.edit_window_minutes := v_edit_min;

  v_start_hhmm := to_char(COALESCE(NEW.start_time::time, '07:00'::time), 'HH24:MI');
  v_end_hhmm := to_char(COALESCE(NEW.end_time::time, '15:00'::time), 'HH24:MI');

  BEGIN
    v_end_time := NEW.end_time::time;
    NEW.deadline_time := to_char(v_end_time + make_interval(mins => v_edit_min), 'HH24:MI');
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  IF NEW.connected_modules IS NULL THEN
    NEW.connected_modules := '{"wo":true,"activity":true,"pm":true,"suhu":true}'::jsonb;
  END IF;

  IF NEW.module_windows IS NULL THEN
    NEW.module_windows := jsonb_build_object(
      'wo', jsonb_build_object('enabled', COALESCE((NEW.connected_modules ->> 'wo')::boolean, true), 'fill_start', v_start_hhmm, 'fill_end', v_end_hhmm, 'extend_minutes', v_edit_min),
      'activity', jsonb_build_object('enabled', COALESCE((NEW.connected_modules ->> 'activity')::boolean, true), 'fill_start', v_start_hhmm, 'fill_end', v_end_hhmm, 'extend_minutes', v_edit_min),
      'pm', jsonb_build_object('enabled', COALESCE((NEW.connected_modules ->> 'pm')::boolean, true), 'fill_start', v_start_hhmm, 'fill_end', v_end_hhmm, 'extend_minutes', v_edit_min),
      'suhu', jsonb_build_object('enabled', COALESCE((NEW.connected_modules ->> 'suhu')::boolean, true), 'fill_start', v_start_hhmm, 'fill_end', v_end_hhmm, 'extend_minutes', v_edit_min)
    );
  ELSE
    NEW.connected_modules := jsonb_build_object(
      'wo', COALESCE((NEW.module_windows -> 'wo' ->> 'enabled')::boolean, COALESCE((NEW.connected_modules ->> 'wo')::boolean, true)),
      'activity', COALESCE((NEW.module_windows -> 'activity' ->> 'enabled')::boolean, COALESCE((NEW.connected_modules ->> 'activity')::boolean, true)),
      'pm', COALESCE((NEW.module_windows -> 'pm' ->> 'enabled')::boolean, COALESCE((NEW.connected_modules ->> 'pm')::boolean, true)),
      'suhu', COALESCE((NEW.module_windows -> 'suhu' ->> 'enabled')::boolean, COALESCE((NEW.connected_modules ->> 'suhu')::boolean, true))
    );
  END IF;

  RETURN NEW;
END;
$$;

-- Helper server-side cek jendela pengisian per modul + per shift (memperhitungkan extend_minutes per modul & override harian)
CREATE OR REPLACE FUNCTION public.is_within_shift_module_window(
  p_log_date date,
  p_shift integer,
  p_modul text DEFAULT 'suhu'
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sched record;
  v_win jsonb;
  v_enabled boolean;
  v_fill_start time;
  v_fill_end time;
  v_shift_start time;
  v_mod_ext_min integer := 0;
  v_ext_min integer := 0;
  v_win_start_ts timestamp;
  v_win_end_ts timestamp;
  v_wib_now timestamp;
BEGIN
  IF public.is_admin_or_super() THEN
    RETURN true;
  END IF;

  SELECT start_time, end_time, edit_window_minutes, module_windows
  INTO v_sched
  FROM public.shift_schedules
  WHERE shift = p_shift
    AND is_active = true
  LIMIT 1;

  IF v_sched.start_time IS NULL THEN
    RETURN false;
  END IF;

  v_win := v_sched.module_windows -> p_modul;
  v_enabled := COALESCE((v_win ->> 'enabled')::boolean, true);
  IF NOT v_enabled THEN
    RETURN false;
  END IF;

  v_shift_start := COALESCE(v_sched.start_time::time, '07:00'::time);
  v_fill_start := COALESCE(NULLIF(trim(v_win ->> 'fill_start'), '')::time, v_shift_start);
  v_fill_end := COALESCE(NULLIF(trim(v_win ->> 'fill_end'), '')::time, COALESCE(v_sched.end_time::time, '15:00'::time));
  v_mod_ext_min := GREATEST(0, COALESCE((v_win ->> 'extend_minutes')::integer, v_sched.edit_window_minutes, 0));

  SELECT COALESCE(extend_menit, 0)
  INTO v_ext_min
  FROM public.shift_extend_overrides
  WHERE tanggal = p_log_date
    AND shift = p_shift
  LIMIT 1;

  v_win_start_ts := p_log_date::timestamp + v_fill_start + CASE WHEN v_fill_start < v_shift_start THEN interval '1 day' ELSE interval '0 day' END;
  v_win_end_ts := p_log_date::timestamp + v_fill_end + CASE WHEN (v_fill_start < v_shift_start OR v_fill_end <= v_fill_start) THEN interval '1 day' ELSE interval '0 day' END
    + make_interval(mins => v_mod_ext_min + COALESCE(v_ext_min, 0));

  v_wib_now := now() AT TIME ZONE 'Asia/Jakarta';
  RETURN v_wib_now >= v_win_start_ts AND v_wib_now <= v_win_end_ts;
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. UPGRADE TABEL `activity_outstandings` & `work_orders` + TABEL KPI TEKNISI
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  c_name text;
BEGIN
  FOR c_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.activity_outstandings'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%target_shift%'
  LOOP
    EXECUTE format('ALTER TABLE public.activity_outstandings DROP CONSTRAINT %I', c_name);
  END LOOP;

  ALTER TABLE public.activity_outstandings
    ADD CONSTRAINT activity_outstandings_target_shift_check
    CHECK (target_shift IN (0, 1, 2, 3));
END $$;

ALTER TABLE public.activity_outstandings
  ADD COLUMN IF NOT EXISTS target_operational_date date,
  ADD COLUMN IF NOT EXISTS title text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS source_handover_id uuid REFERENCES public.shift_handovers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS escalation_status text NOT NULL DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS escalation_reason text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS escalation_action text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS escalated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS escalated_by_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS escalated_at timestamptz,
  ADD COLUMN IF NOT EXISTS kpi_penalty_flag boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS kpi_excused_flag boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS missed_at timestamptz,
  ADD COLUMN IF NOT EXISTS assigned_technician_ids uuid[] NOT NULL DEFAULT '{}';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.activity_outstandings'::regclass
      AND conname = 'activity_outstandings_escalation_status_check'
  ) THEN
    ALTER TABLE public.activity_outstandings
      ADD CONSTRAINT activity_outstandings_escalation_status_check
      CHECK (escalation_status IN ('NONE', 'HANDOVER_NEXT', 'WAITING_ADMIN_RESCHEDULE', 'MISSED', 'RESCHEDULED'));
  END IF;
END $$;

ALTER TABLE public.work_orders
  ADD COLUMN IF NOT EXISTS target_shift integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS target_operational_date date,
  ADD COLUMN IF NOT EXISTS escalation_status text NOT NULL DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS escalation_reason text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS escalation_action text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS escalated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS escalated_by_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS escalated_at timestamptz,
  ADD COLUMN IF NOT EXISTS kpi_penalty_flag boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS kpi_excused_flag boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS missed_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.work_orders'::regclass
      AND conname = 'work_orders_target_shift_check'
  ) THEN
    ALTER TABLE public.work_orders
      ADD CONSTRAINT work_orders_target_shift_check
      CHECK (target_shift IN (0, 1, 2, 3));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.work_orders'::regclass
      AND conname = 'work_orders_escalation_status_check'
  ) THEN
    ALTER TABLE public.work_orders
      ADD CONSTRAINT work_orders_escalation_status_check
      CHECK (escalation_status IN ('NONE', 'HANDOVER_NEXT', 'WAITING_ADMIN_RESCHEDULE', 'MISSED', 'RESCHEDULED'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_activity_outstandings_escalation
  ON public.activity_outstandings (status, target_shift, target_operational_date, escalation_status);
CREATE INDEX IF NOT EXISTS idx_work_orders_target_shift_escalation
  ON public.work_orders (status, target_shift, target_operational_date, escalation_status);

-- Tabel Permanen Event KPI Teknisi (Missed vs Excused Oper/Reschedule)
CREATE TABLE IF NOT EXISTS public.technician_kpi_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_type text NOT NULL CHECK (item_type IN ('ACTIVITY', 'WO')),
  item_id uuid NOT NULL,
  item_code text NOT NULL DEFAULT '',
  operational_date date NOT NULL,
  shift integer NOT NULL CHECK (shift BETWEEN 1 AND 3),
  technician_id uuid REFERENCES public.technicians(id) ON DELETE SET NULL,
  user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  technician_name text NOT NULL DEFAULT '',
  event_type text NOT NULL CHECK (event_type IN ('MISSED', 'EXCUSED_OPER', 'EXCUSED_RESCHEDULE', 'COMPLETED')),
  kpi_penalty_flag boolean NOT NULL DEFAULT false,
  kpi_score_delta numeric(6,2) NOT NULL DEFAULT 0,
  reason text NOT NULL DEFAULT '',
  target_next_shift integer CHECK (target_next_shift IS NULL OR target_next_shift BETWEEN 0 AND 3),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_technician_kpi_event_dedup
  ON public.technician_kpi_events (
    item_type,
    item_id,
    operational_date,
    shift,
    event_type,
    COALESCE(user_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(technician_id, '00000000-0000-0000-0000-000000000000'::uuid)
  );

CREATE INDEX IF NOT EXISTS idx_technician_kpi_events_lookup
  ON public.technician_kpi_events (operational_date DESC, shift, user_id, technician_id);

ALTER TABLE public.technician_kpi_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "technician_kpi_events_select_auth" ON public.technician_kpi_events;
CREATE POLICY "technician_kpi_events_select_auth"
  ON public.technician_kpi_events FOR SELECT TO authenticated
  USING (public.is_authenticated_active());

DROP POLICY IF EXISTS "technician_kpi_events_write_admin" ON public.technician_kpi_events;
CREATE POLICY "technician_kpi_events_write_admin"
  ON public.technician_kpi_events FOR ALL TO authenticated
  USING (public.is_admin_or_super())
  WITH CHECK (public.is_admin_or_super());

-- Publikasikan `work_orders` & `technician_kpi_events` ke supabase_realtime
DO $$
DECLARE
  tbl text;
  rt_tables text[] := ARRAY['technician_kpi_events'];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH tbl IN ARRAY rt_tables LOOP
      IF NOT EXISTS (
        SELECT 1
        FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = tbl
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
      END IF;
    END LOOP;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 3. BACKFILL DATA OUTSTANDING LEGACY YANG BELUM TERSINKRON (ST-0001 & ACT TEMPORARY)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_act record;
  v_ho record;
  v_out_id uuid;
  v_out_code text;
  v_seq integer;
  v_ym text;
  v_target_sh integer;
BEGIN
  -- 3A. Backfill activity_logs Temporary / Open / Pending yang belum punya outstanding_id
  FOR v_act IN
    SELECT *
    FROM public.activity_logs
    WHERE outstanding_id IS NULL
      AND status <> 'DRAFT'
      AND (completion_status = 'Temporary' OR status IN ('Open', 'Pending', 'In Progress'))
    ORDER BY created_at ASC
  LOOP
    v_ym := to_char(COALESCE(v_act.tanggal, CURRENT_DATE), 'YYYY/MM');
    SELECT COALESCE(MAX((regexp_match(outstanding_code, '(\d+)$'))[1]::integer), 0) + 1
    INTO v_seq
    FROM public.activity_outstandings
    WHERE outstanding_code LIKE ('OUT-' || v_ym || '/%');

    v_out_code := 'OUT-' || v_ym || '/' || lpad(v_seq::text, 4, '0');
    v_target_sh := 0; -- Semua Shift untuk backfill agar langsung terlihat tanpa false-positive Missed

    INSERT INTO public.activity_outstandings (
      outstanding_code,
      status,
      temporary_sub_status,
      bagian,
      target_shift,
      target_operational_date,
      title,
      description,
      root_activity_id,
      latest_activity_id,
      created_by
    ) VALUES (
      v_out_code,
      'Open',
      CASE
        WHEN v_act.temporary_sub_status IN ('Jalan dengan catatan', 'Not Done') THEN v_act.temporary_sub_status
        ELSE 'Jalan dengan catatan'
      END,
      CASE WHEN v_act.bagian_dept IN ('Facility', 'Machine') THEN v_act.bagian_dept ELSE 'Machine' END,
      v_target_sh,
      NULL,
      COALESCE(NULLIF(trim(v_act.nama_mesin), ''), NULLIF(trim(v_act.lokasi), ''), v_act.activity_code),
      COALESCE(NULLIF(trim(v_act.issue_text), ''), NULLIF(trim(v_act.problems), ''), v_act.detail_text, ''),
      v_act.id,
      v_act.id,
      v_act.created_by
    )
    RETURNING id INTO v_out_id;

    UPDATE public.activity_logs
    SET outstanding_id = v_out_id,
        completion_status = 'Temporary',
        temporary_sub_status = CASE
          WHEN temporary_sub_status IN ('Jalan dengan catatan', 'Not Done') THEN temporary_sub_status
          ELSE 'Jalan dengan catatan'
        END
    WHERE id = v_act.id;
  END LOOP;

  -- 3B. Backfill shift_handovers aktif (mis. ST-0001 "trafo meledak") yang outstanding_ids kosong
  FOR v_ho IN
    SELECT *
    FROM public.shift_handovers
    WHERE is_active_banner = true
      AND status = 'Menunggu Serah Terima'
      AND (outstanding_ids IS NULL OR jsonb_array_length(outstanding_ids) = 0)
      AND NOT EXISTS (
        SELECT 1 FROM public.activity_outstandings ao WHERE ao.source_handover_id = shift_handovers.id
      )
    ORDER BY created_at ASC
  LOOP
    v_ym := to_char(COALESCE(v_ho.tanggal, CURRENT_DATE), 'YYYY/MM');
    SELECT COALESCE(MAX((regexp_match(outstanding_code, '(\d+)$'))[1]::integer), 0) + 1
    INTO v_seq
    FROM public.activity_outstandings
    WHERE outstanding_code LIKE ('OUT-' || v_ym || '/%');

    v_out_code := 'OUT-' || v_ym || '/' || lpad(v_seq::text, 4, '0');
    v_target_sh := CASE WHEN v_ho.to_shift BETWEEN 1 AND 3 THEN v_ho.to_shift ELSE 0 END;

    INSERT INTO public.activity_outstandings (
      outstanding_code,
      status,
      temporary_sub_status,
      bagian,
      target_shift,
      target_operational_date,
      title,
      description,
      source_handover_id,
      created_by
    ) VALUES (
      v_out_code,
      'Open',
      'Not Done',
      'Facility',
      v_target_sh,
      NULL,
      format('%s — %s', v_ho.handover_code, COALESCE(NULLIF(trim(v_ho.catatan), ''), 'Serah Terima Shift')),
      trim(CONCAT_WS(' · ', NULLIF(trim(v_ho.catatan), ''), NULLIF(trim(v_ho.hal_penting), ''))),
      v_ho.id,
      v_ho.dari_user_id
    )
    RETURNING id INTO v_out_id;

    UPDATE public.shift_handovers
    SET outstanding_ids = jsonb_build_array(v_out_id),
        updated_at = now()
    WHERE id = v_ho.id;
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 4. PERBARUI RPC ACTIVITY & OVERRIDE SHIFT (DUKUNGAN TARGET SHIFT 0..3 & RESET ESCALATION)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_override_outstanding_shift(
  p_outstanding_id uuid,
  p_target_shift integer,
  p_target_user_ids jsonb DEFAULT '[]'::jsonb,
  p_catatan text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin record;
  v_out record;
  v_wib_now timestamp := now() AT TIME ZONE 'Asia/Jakarta';
  v_ho_code text;
  v_shift_label text;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat mengatur target shift Outstanding.';
  END IF;

  IF p_target_shift NOT IN (0, 1, 2, 3) THEN
    RAISE EXCEPTION 'Target shift harus 0 (Semua Shift), 1, 2, atau 3.';
  END IF;

  SELECT id, username, full_name INTO v_admin
  FROM public.users
  WHERE id = public.get_current_app_user_id()
  LIMIT 1;

  SELECT * INTO v_out
  FROM public.activity_outstandings
  WHERE id = p_outstanding_id
  FOR UPDATE;

  IF v_out.id IS NULL OR v_out.status <> 'Open' THEN
    RAISE EXCEPTION 'Outstanding tidak ditemukan atau sudah selesai (Done).';
  END IF;

  v_shift_label := CASE WHEN p_target_shift = 0 THEN 'Semua Shift' ELSE format('Shift %s', p_target_shift) END;

  UPDATE public.activity_outstandings
  SET target_shift = p_target_shift,
      target_operational_date = CASE WHEN p_target_shift = 0 THEN NULL ELSE v_wib_now::date END,
      escalation_status = CASE WHEN p_target_shift = 0 THEN 'NONE' ELSE 'RESCHEDULED' END,
      escalation_reason = COALESCE(NULLIF(trim(p_catatan), ''), escalation_reason),
      kpi_excused_flag = false,
      kpi_penalty_flag = false,
      missed_at = NULL,
      updated_at = now()
  WHERE id = v_out.id;

  UPDATE public.shift_handovers
  SET is_active_banner = false,
      updated_at = now()
  WHERE is_active_banner = true
    AND outstanding_ids ? v_out.id::text;

  v_ho_code := 'ST-OVR-' || to_char(v_wib_now, 'YYYYMMDDHH24MISS');
  INSERT INTO public.shift_handovers (
    handover_code, tanggal, shift, nama_shift, from_shift, to_shift,
    dari_user_id, dari_nama, dari_username,
    catatan, hal_penting, target_user_ids, outstanding_ids,
    is_auto_generated, is_active_banner, status
  ) VALUES (
    v_ho_code,
    v_wib_now::date,
    CASE WHEN p_target_shift = 0 THEN 1 ELSE p_target_shift END,
    format('Override -> %s', v_shift_label),
    CASE WHEN v_out.target_shift BETWEEN 1 AND 3 THEN v_out.target_shift ELSE NULL END,
    CASE WHEN p_target_shift BETWEEN 1 AND 3 THEN p_target_shift ELSE NULL END,
    v_admin.id, v_admin.full_name, v_admin.username,
    COALESCE(NULLIF(trim(p_catatan), ''), format('Penjadwalan ulang Outstanding %s ke %s.', v_out.outstanding_code, v_shift_label)),
    format('Outstanding %s (%s)', v_out.outstanding_code, v_out.temporary_sub_status),
    COALESCE(p_target_user_ids, '[]'::jsonb),
    jsonb_build_array(v_out.id),
    false, true, 'Menunggu Serah Terima'
  );

  INSERT INTO public.notifications (
    target_audience, judul, pesan, tautan_modul, ref_id, tipe, created_by
  ) VALUES (
    jsonb_build_array('super_admin', 'admin', 'koordinator', 'teknisi'),
    format('Penugasan Outstanding %s -> %s', v_out.outstanding_code, v_shift_label),
    COALESCE(NULLIF(trim(p_catatan), ''), format('Outstanding %s diarahkan ke %s oleh %s.', v_out.outstanding_code, v_shift_label, v_admin.full_name)),
    'outstanding_activity',
    v_out.outstanding_code,
    'waspada',
    v_admin.id
  );

  RETURN jsonb_build_object('outstanding_id', v_out.id, 'target_shift', p_target_shift, 'handover_code', v_ho_code);
END;
$$;

-- Perbarui rpc_submit_activity_fr43 agar juga mengisi target_operational_date, title, description & menutup source_handover_id jika ada
CREATE OR REPLACE FUNCTION public.rpc_submit_activity_fr43(
  p_bagian_dept text,
  p_area_id uuid DEFAULT NULL,
  p_room_id uuid DEFAULT NULL,
  p_room_name text DEFAULT '',
  p_asset_id uuid DEFAULT NULL,
  p_is_non_machine boolean DEFAULT false,
  p_activity_types jsonb DEFAULT '[]'::jsonb,
  p_pic jsonb DEFAULT '[]'::jsonb,
  p_started_at timestamptz DEFAULT NULL,
  p_finished_at timestamptz DEFAULT NULL,
  p_planning_text text DEFAULT '',
  p_issue_text text DEFAULT '',
  p_issue_photos jsonb DEFAULT '[]'::jsonb,
  p_detail_text text DEFAULT '',
  p_action_photos jsonb DEFAULT '[]'::jsonb,
  p_result_photos jsonb DEFAULT '[]'::jsonb,
  p_tools_out jsonb DEFAULT '[]'::jsonb,
  p_tools_in jsonb DEFAULT '[]'::jsonb,
  p_parts jsonb DEFAULT '[]'::jsonb,
  p_completion_status text DEFAULT 'Final',
  p_temporary_sub_status text DEFAULT '',
  p_outstanding_id uuid DEFAULT NULL,
  p_parent_activity_id uuid DEFAULT NULL,
  p_signatures jsonb DEFAULT '{}'::jsonb,
  p_qc_checklist jsonb DEFAULT '[]'::jsonb,
  p_override_date date DEFAULT NULL,
  p_override_shift integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user record;
  v_asset record;
  v_area record;
  v_room record;
  v_wib_now timestamp := now() AT TIME ZONE 'Asia/Jakarta';
  v_eff_date date;
  v_eff_shift integer;
  v_next_shift integer;
  v_next_op_date date;
  v_started timestamptz;
  v_finished timestamptz;
  v_durasi integer := 0;
  v_sched record;
  v_shift_start_ts timestamp;
  v_shift_end_ts timestamp;
  v_started_wib timestamp;
  v_finished_wib timestamp;
  v_ym text;
  v_next_seq integer;
  v_next_log integer;
  v_act_code text;
  v_act_id uuid;
  v_pic_names text := '';
  v_tool_elem jsonb;
  v_tool_rec record;
  v_tool_qty integer;
  v_part_elem jsonb;
  v_sp record;
  v_uom_res record;
  v_qty numeric;
  v_qty_base numeric;
  v_tx_id uuid;
  v_used_json jsonb := '[]'::jsonb;
  v_out_id uuid := p_outstanding_id;
  v_out_code text;
  v_out_seq integer;
  v_approval_status text := 'Draft';
  v_has_tek_sig boolean := false;
  v_has_qc_sig boolean := false;
  v_has_user_sig boolean := false;
  v_ho_code text;
  v_src_ho_id uuid;
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak untuk menyimpan Activity Logbook.';
  END IF;

  SELECT id, username, full_name, role INTO v_user
  FROM public.users
  WHERE id = public.get_current_app_user_id()
  LIMIT 1;

  IF p_bagian_dept NOT IN ('Facility', 'Machine') THEN
    RAISE EXCEPTION 'Bagian harus Facility atau Machine.';
  END IF;

  IF p_completion_status NOT IN ('Temporary', 'Final') THEN
    RAISE EXCEPTION 'Status penyelesaian harus Temporary atau Final.';
  END IF;

  IF p_completion_status = 'Temporary'
     AND p_temporary_sub_status NOT IN ('Jalan dengan catatan', 'Not Done') THEN
    RAISE EXCEPTION 'Sub-status Temporary wajib dipilih (Jalan dengan catatan atau Not Done).';
  END IF;

  IF jsonb_typeof(COALESCE(p_issue_photos, '[]'::jsonb)) <> 'array'
     OR jsonb_array_length(COALESCE(p_issue_photos, '[]'::jsonb)) < 1 THEN
    RAISE EXCEPTION 'Blok Issue & Kondisi Sebelumnya wajib melampirkan minimal 1 foto.';
  END IF;

  IF (jsonb_array_length(COALESCE(p_action_photos, '[]'::jsonb))
      + jsonb_array_length(COALESCE(p_result_photos, '[]'::jsonb))) < 1 THEN
    RAISE EXCEPTION 'Blok Rincian Aktivitas & Kondisi Setelahnya wajib melampirkan minimal 1 foto.';
  END IF;

  IF jsonb_array_length(COALESCE(p_issue_photos, '[]'::jsonb)) > 3
     OR jsonb_array_length(COALESCE(p_action_photos, '[]'::jsonb)) > 3
     OR jsonb_array_length(COALESCE(p_result_photos, '[]'::jsonb)) > 3 THEN
    RAISE EXCEPTION 'Jumlah slot foto melebihi batas maksimal (3 Issue, 3 Langkah, 3 Hasil).';
  END IF;

  IF jsonb_array_length(COALESCE(p_tools_out, '[]'::jsonb)) > 10
     OR jsonb_array_length(COALESCE(p_tools_in, '[]'::jsonb)) > 10 THEN
    RAISE EXCEPTION 'Daftar peralatan maksimal 10 baris.';
  END IF;

  IF v_user.role IN ('super_admin', 'admin') AND p_override_date IS NOT NULL THEN
    v_eff_date := p_override_date;
  ELSE
    v_eff_date := v_wib_now::date;
  END IF;

  IF v_user.role IN ('super_admin', 'admin') AND p_override_shift BETWEEN 1 AND 3 THEN
    v_eff_shift := p_override_shift;
  ELSE
    v_eff_shift := CASE
      WHEN EXTRACT(HOUR FROM v_wib_now) >= 7 AND EXTRACT(HOUR FROM v_wib_now) < 15 THEN 1
      WHEN EXTRACT(HOUR FROM v_wib_now) >= 15 AND EXTRACT(HOUR FROM v_wib_now) < 23 THEN 2
      ELSE 3
    END;
  END IF;

  v_next_shift := CASE v_eff_shift WHEN 1 THEN 2 WHEN 2 THEN 3 ELSE 1 END;
  v_next_op_date := CASE WHEN v_eff_shift = 3 THEN (v_eff_date + interval '1 day')::date ELSE v_eff_date END;

  v_started := COALESCE(p_started_at, now());
  v_finished := COALESCE(p_finished_at, now());
  IF v_finished < v_started THEN
    v_finished := v_finished + interval '1 day';
  END IF;
  v_durasi := GREATEST(0, round(EXTRACT(EPOCH FROM (v_finished - v_started)) / 60.0)::integer);

  IF NOT public.is_admin_or_super() THEN
    IF NOT public.is_within_shift_module_window(v_eff_date, v_eff_shift, 'activity') THEN
      RAISE EXCEPTION 'Jendela pengisian Activity Logbook Shift % sedang ditutup. Hubungi Admin di Database > Teknisi & Shift > Jam Operasional.', v_eff_shift;
    END IF;

    SELECT start_time, end_time INTO v_sched
    FROM public.shift_schedules
    WHERE shift = v_eff_shift AND is_active = true
    LIMIT 1;

    IF v_sched.start_time IS NOT NULL AND v_sched.end_time IS NOT NULL THEN
      v_shift_start_ts := v_eff_date::timestamp + v_sched.start_time::time;
      v_shift_end_ts := v_eff_date::timestamp + v_sched.end_time::time
        + CASE WHEN v_sched.end_time::time <= v_sched.start_time::time THEN interval '1 day' ELSE interval '0 day' END;
      v_started_wib := v_started AT TIME ZONE 'Asia/Jakarta';
      v_finished_wib := v_finished AT TIME ZONE 'Asia/Jakarta';

      IF v_started_wib < v_shift_start_ts OR v_started_wib > v_shift_end_ts
         OR v_finished_wib < v_shift_start_ts OR v_finished_wib > v_shift_end_ts THEN
        RAISE EXCEPTION 'Jam Mulai dan Jam Selesai harus berada dalam rentang jam kerja Shift % (% - % WIB).',
          v_eff_shift, to_char(v_sched.start_time::time, 'HH24:MI'), to_char(v_sched.end_time::time, 'HH24:MI');
      END IF;
    END IF;
  END IF;

  FOR v_tool_elem IN SELECT * FROM jsonb_array_elements(COALESCE(p_tools_out, '[]'::jsonb))
  LOOP
    v_tool_qty := COALESCE((v_tool_elem ->> 'qty')::integer, 0);
    IF v_tool_qty <= 0 THEN CONTINUE; END IF;
    IF NULLIF(trim(COALESCE(v_tool_elem ->> 'tool_id', '')), '') IS NOT NULL THEN
      SELECT id, nama_alat, jumlah_tersedia INTO v_tool_rec
      FROM public.tools_master
      WHERE id = (v_tool_elem ->> 'tool_id')::uuid
      FOR UPDATE;
      IF v_tool_rec.id IS NULL THEN
        RAISE EXCEPTION 'Alat kerja tidak ditemukan di Master Alat.';
      END IF;
      IF v_tool_qty > v_tool_rec.jumlah_tersedia THEN
        RAISE EXCEPTION 'Jumlah alat "%" (%) melebihi stok tersedia (%).',
          v_tool_rec.nama_alat, v_tool_qty, v_tool_rec.jumlah_tersedia;
      END IF;
    END IF;
  END LOOP;

  IF p_area_id IS NOT NULL THEN
    SELECT id, gedung, area_name INTO v_area FROM public.master_areas WHERE id = p_area_id;
  END IF;
  IF p_room_id IS NOT NULL THEN
    SELECT id, room_name INTO v_room FROM public.master_rooms WHERE id = p_room_id;
  END IF;
  IF NOT p_is_non_machine AND p_asset_id IS NOT NULL THEN
    SELECT id, asset_code, asset_name, lokasi INTO v_asset FROM public.master_assets WHERE id = p_asset_id;
  END IF;

  SELECT COALESCE(string_agg(elem ->> 'nama', ', '), v_user.full_name)
  INTO v_pic_names
  FROM jsonb_array_elements(COALESCE(p_pic, '[]'::jsonb)) elem;

  v_ym := to_char(v_eff_date, 'YYYY/MM');
  PERFORM pg_advisory_xact_lock(hashtext('act_code_gen_' || v_ym));

  SELECT COALESCE(MAX((regexp_match(activity_code, '(\d+)$'))[1]::integer), 0) + 1
  INTO v_next_seq
  FROM public.activity_logs
  WHERE activity_code LIKE ('ACT-' || v_ym || '/%');
  v_act_code := 'ACT-' || v_ym || '/' || lpad(v_next_seq::text, 4, '0');

  PERFORM pg_advisory_xact_lock(hashtext('activity_no_log_gen'));
  SELECT COALESCE(MAX(no_log), 0) + 1 INTO v_next_log FROM public.activity_logs;

  FOR v_part_elem IN SELECT * FROM jsonb_array_elements(COALESCE(p_parts, '[]'::jsonb))
  LOOP
    v_qty := COALESCE((v_part_elem ->> 'qty')::numeric, 0);
    IF v_qty <= 0 THEN CONTINUE; END IF;

    SELECT id, part_code, part_name, unit INTO v_sp
    FROM public.master_spareparts
    WHERE id = (v_part_elem ->> 'sparepart_id')::uuid;
    IF v_sp.id IS NULL THEN
      RAISE EXCEPTION 'Sparepart tidak ditemukan.';
    END IF;

    SELECT * INTO v_uom_res
    FROM public.fn_resolve_sparepart_uom_factor(
      v_sp.id,
      NULLIF(trim(COALESCE(v_part_elem ->> 'uom_id', '')), '')::uuid,
      NULLIF(trim(COALESCE(v_part_elem ->> 'satuan', v_part_elem ->> 'unit', '')), '')
    );

    v_qty_base := ROUND(v_qty * v_uom_res.conversion_factor, 4);

    v_tx_id := public.fn_deduct_sparepart_stock(
      v_sp.id, v_qty, NULL, v_act_code, 'ACTIVITY',
      COALESCE(v_asset.lokasi, v_area.area_name, ''),
      v_pic_names,
      format('Pemakaian Activity %s', v_act_code),
      v_user.id,
      v_uom_res.kode_satuan,
      v_uom_res.uom_id
    );

    v_used_json := v_used_json || jsonb_build_object(
      'sparepart_id', v_sp.id,
      'part_code', v_sp.part_code,
      'part_name', v_sp.part_name,
      'unit', v_uom_res.kode_satuan,
      'uom_id', v_uom_res.uom_id,
      'qty', v_qty,
      'conversion_factor', v_uom_res.conversion_factor,
      'qty_base', v_qty_base,
      'base_unit', v_uom_res.base_kode_satuan,
      'tx_id', v_tx_id
    );
  END LOOP;

  v_has_tek_sig := jsonb_array_length(COALESCE(p_signatures -> 'teknisi', '[]'::jsonb)) > 0;
  v_has_qc_sig := NULLIF(trim(COALESCE(p_signatures -> 'qc' ->> 'path', '')), '') IS NOT NULL;
  v_has_user_sig := NULLIF(trim(COALESCE(p_signatures -> 'user' ->> 'path', '')), '') IS NOT NULL;
  IF v_has_tek_sig AND v_has_qc_sig AND v_has_user_sig THEN
    v_approval_status := 'TTD Lengkap';
  ELSIF v_has_tek_sig THEN
    v_approval_status := 'TTD Teknisi';
  ELSE
    v_approval_status := 'Draft';
  END IF;

  IF p_completion_status = 'Temporary' AND v_out_id IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('out_code_gen_' || v_ym));
    SELECT COALESCE(MAX((regexp_match(outstanding_code, '(\d+)$'))[1]::integer), 0) + 1
    INTO v_out_seq
    FROM public.activity_outstandings
    WHERE outstanding_code LIKE ('OUT-' || v_ym || '/%');
    v_out_code := 'OUT-' || v_ym || '/' || lpad(v_out_seq::text, 4, '0');

    INSERT INTO public.activity_outstandings (
      outstanding_code, status, temporary_sub_status, bagian,
      target_shift, target_operational_date, title, description, created_by
    ) VALUES (
      v_out_code, 'Open', p_temporary_sub_status, p_bagian_dept,
      v_next_shift, v_next_op_date,
      CASE WHEN p_is_non_machine THEN 'Umum / Non-Mesin' ELSE COALESCE(v_asset.asset_name, '') END,
      left(trim(COALESCE(p_issue_text, '')), 250),
      v_user.id
    )
    RETURNING id INTO v_out_id;
  END IF;

  INSERT INTO public.activity_logs (
    no_log, activity_code, tahun, tanggal, shift, pic, pic_names,
    waktu_mulai, waktu_akhir, started_at, finished_at, durasi_menit,
    jenis_pekerjaan, gedung, bagian, bagian_dept, lokasi,
    area_id, room_id, room_name, asset_id, is_non_machine,
    id_mesin, nama_mesin, kategori_ampoe,
    activity_types, planning_text, issue_text, issue_photos,
    detail_text, action_photos, result_photos,
    problems, do_action, tools_out, tools_in, qc_checklist,
    part_used, status, completion_status, temporary_sub_status,
    outstanding_id, parent_activity_id, signatures, approval_status,
    created_by, created_by_name
  ) VALUES (
    v_next_log, v_act_code, EXTRACT(YEAR FROM v_eff_date)::integer, v_eff_date, v_eff_shift,
    COALESCE(p_pic, '[]'::jsonb), COALESCE(NULLIF(v_pic_names, ''), v_user.full_name),
    (v_started AT TIME ZONE 'Asia/Jakarta')::time,
    (v_finished AT TIME ZONE 'Asia/Jakarta')::time,
    v_started, v_finished, v_durasi,
    COALESCE((p_activity_types ->> 0), 'Perbaikan'),
    COALESCE(v_area.gedung, 'LBI 1'),
    CASE WHEN p_bagian_dept = 'Facility' THEN 'Facility' ELSE 'Mesin Produksi' END,
    p_bagian_dept,
    COALESCE(v_asset.lokasi, v_area.area_name, ''),
    p_area_id, p_room_id, COALESCE(v_room.room_name, trim(COALESCE(p_room_name, ''))),
    CASE WHEN p_is_non_machine THEN NULL ELSE p_asset_id END,
    p_is_non_machine,
    CASE WHEN p_is_non_machine THEN 'NON-MESIN' ELSE COALESCE(v_asset.asset_code, '') END,
    CASE WHEN p_is_non_machine THEN 'Umum / Non-Mesin' ELSE COALESCE(v_asset.asset_name, '') END,
    'M',
    COALESCE(p_activity_types, '[]'::jsonb),
    trim(COALESCE(p_planning_text, '')),
    trim(COALESCE(p_issue_text, '')),
    COALESCE(p_issue_photos, '[]'::jsonb),
    trim(COALESCE(p_detail_text, '')),
    COALESCE(p_action_photos, '[]'::jsonb),
    COALESCE(p_result_photos, '[]'::jsonb),
    trim(COALESCE(p_issue_text, '')),
    trim(COALESCE(p_detail_text, '')),
    COALESCE(p_tools_out, '[]'::jsonb),
    COALESCE(p_tools_in, '[]'::jsonb),
    COALESCE(p_qc_checklist, '[]'::jsonb),
    v_used_json,
    CASE WHEN p_completion_status = 'Final' THEN 'Selesai' ELSE 'Pending' END,
    p_completion_status,
    CASE WHEN p_completion_status = 'Temporary' THEN p_temporary_sub_status ELSE '' END,
    v_out_id,
    p_parent_activity_id,
    COALESCE(p_signatures, '{}'::jsonb),
    v_approval_status,
    v_user.id,
    v_user.full_name
  )
  RETURNING id INTO v_act_id;

  IF v_out_id IS NOT NULL THEN
    SELECT source_handover_id INTO v_src_ho_id
    FROM public.activity_outstandings
    WHERE id = v_out_id;

    IF p_completion_status = 'Temporary' THEN
      UPDATE public.activity_outstandings
      SET status = 'Open',
          temporary_sub_status = p_temporary_sub_status,
          target_shift = v_next_shift,
          target_operational_date = v_next_op_date,
          escalation_status = 'HANDOVER_NEXT',
          kpi_excused_flag = false,
          kpi_penalty_flag = false,
          missed_at = NULL,
          title = COALESCE(NULLIF(title, ''), CASE WHEN p_is_non_machine THEN 'Umum / Non-Mesin' ELSE COALESCE(v_asset.asset_name, '') END),
          description = COALESCE(NULLIF(trim(p_issue_text), ''), description),
          root_activity_id = COALESCE(root_activity_id, v_act_id),
          latest_activity_id = v_act_id,
          updated_at = now()
      WHERE id = v_out_id;

      UPDATE public.shift_handovers
      SET is_active_banner = false, updated_at = now()
      WHERE is_active_banner = true AND (outstanding_ids ? v_out_id::text OR id = v_src_ho_id);

      v_ho_code := 'ST-' || to_char(v_wib_now, 'YYYYMMDDHH24MISS') || '-' || lpad((floor(random() * 90 + 10))::int::text, 2, '0');
      INSERT INTO public.shift_handovers (
        handover_code, tanggal, shift, nama_shift, from_shift, to_shift,
        dari_user_id, dari_nama, dari_username,
        catatan, hal_penting, outstanding_ids,
        is_auto_generated, is_active_banner, status
      ) VALUES (
        v_ho_code, v_eff_date, v_eff_shift, format('Shift %s -> Shift %s', v_eff_shift, v_next_shift),
        v_eff_shift, v_next_shift,
        v_user.id, v_user.full_name, v_user.username,
        format('Activity %s berstatus Temporary (%s): %s', v_act_code, p_temporary_sub_status, left(trim(COALESCE(p_issue_text, '')), 180)),
        format('Tindak lanjut dari %s (%s)', v_act_code, COALESCE(v_asset.asset_name, 'Umum / Non-Mesin')),
        jsonb_build_array(v_out_id),
        true, true, 'Menunggu Serah Terima'
      );

      INSERT INTO public.notifications (
        target_audience, judul, pesan, tautan_modul, ref_id, tipe, created_by
      ) VALUES (
        jsonb_build_array('super_admin', 'admin', 'koordinator', 'teknisi'),
        format('Outstanding %s (%s • %s)', v_act_code, p_temporary_sub_status, p_bagian_dept),
        format('Diteruskan otomatis ke Shift %s oleh %s: %s', v_next_shift, v_user.full_name, left(trim(COALESCE(p_issue_text, '')), 140)),
        'outstanding_activity', v_act_code,
        CASE WHEN p_temporary_sub_status = 'Not Done' THEN 'kritis' ELSE 'waspada' END,
        v_user.id
      );
    ELSE
      UPDATE public.activity_outstandings
      SET status = 'Done',
          escalation_status = 'NONE',
          latest_activity_id = v_act_id,
          closed_by_activity_id = v_act_id,
          closed_at = now(),
          updated_at = now()
      WHERE id = v_out_id;

      UPDATE public.shift_handovers
      SET is_active_banner = false, status = 'Diterima',
          diterima_user_id = v_user.id, diterima_oleh = v_user.full_name,
          diterima_username = v_user.username, diterima_pada = now(), updated_at = now()
      WHERE is_active_banner = true AND (outstanding_ids ? v_out_id::text OR id = v_src_ho_id);
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'id', v_act_id,
    'activity_code', v_act_code,
    'no_log', v_next_log,
    'outstanding_id', v_out_id,
    'approval_status', v_approval_status,
    'durasi_menit', v_durasi
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. RPC BARU: UPDATE TARGET SHIFT WO, ESKALASI (OPER SHIFT / RESCHEDULE ADMIN),
--    & SINKRONISASI MISSED OUTSTANDING KE KPI TEKNISI
-- ----------------------------------------------------------------------------

-- 5A. Update Target Shift WO (Admin / Super Admin)
CREATE OR REPLACE FUNCTION public.rpc_update_wo_target_shift(
  p_wo_id uuid,
  p_target_shift integer,
  p_target_date date DEFAULT NULL,
  p_catatan text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin record;
  v_wo record;
  v_wib_now timestamp := now() AT TIME ZONE 'Asia/Jakarta';
  v_eff_date date;
  v_shift_label text;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin atau Super Admin yang dapat mengatur Target Shift Work Order.';
  END IF;

  IF p_target_shift NOT IN (0, 1, 2, 3) THEN
    RAISE EXCEPTION 'Target shift harus 0 (Semua Shift), 1, 2, atau 3.';
  END IF;

  SELECT id, full_name INTO v_admin
  FROM public.users
  WHERE id = public.get_current_app_user_id()
  LIMIT 1;

  SELECT * INTO v_wo
  FROM public.work_orders
  WHERE id = p_wo_id
  FOR UPDATE;

  IF v_wo.id IS NULL THEN
    RAISE EXCEPTION 'Work Order tidak ditemukan.';
  END IF;

  v_eff_date := CASE WHEN p_target_shift = 0 THEN NULL ELSE COALESCE(p_target_date, v_wib_now::date) END;
  v_shift_label := CASE WHEN p_target_shift = 0 THEN 'Semua Shift' ELSE format('Shift %s', p_target_shift) END;

  UPDATE public.work_orders
  SET target_shift = p_target_shift,
      target_operational_date = v_eff_date,
      escalation_status = CASE WHEN p_target_shift = 0 THEN 'NONE' ELSE 'RESCHEDULED' END,
      escalation_reason = CASE WHEN trim(COALESCE(p_catatan, '')) <> '' THEN trim(p_catatan) ELSE escalation_reason END,
      kpi_excused_flag = false,
      kpi_penalty_flag = false,
      missed_at = NULL,
      updated_at = now()
  WHERE id = v_wo.id;

  INSERT INTO public.notifications (
    target_audience, judul, pesan, tautan_modul, ref_id, tipe, created_by
  ) VALUES (
    jsonb_build_array('super_admin', 'admin', 'koordinator', 'teknisi'),
    format('Target Shift WO %s -> %s', v_wo.wo_number, v_shift_label),
    COALESCE(NULLIF(trim(p_catatan), ''), format('WO %s dijadwalkan untuk %s oleh %s.', v_wo.wo_number, v_shift_label, v_admin.full_name)),
    'outstanding_wo',
    v_wo.wo_number,
    'info',
    v_admin.id
  );

  RETURN jsonb_build_object('wo_id', v_wo.id, 'wo_number', v_wo.wo_number, 'target_shift', p_target_shift);
END;
$$;

-- 5B. Eskalasi Outstanding oleh Teknisi Shift Aktif / Admin:
--     Wajib isi Alasan Tidak Bisa Dikerjakan -> pilih 'OPER_NEXT_SHIFT' atau 'RESCHEDULE_ADMIN'.
--     Mencatat status EXCUSED di `technician_kpi_events` agar TIDAK mengurangi KPI teknisi.
CREATE OR REPLACE FUNCTION public.rpc_escalate_outstanding_item(
  p_item_type text,              -- 'ACTIVITY' | 'WO'
  p_item_id uuid,
  p_action text,                 -- 'OPER_NEXT_SHIFT' | 'RESCHEDULE_ADMIN'
  p_reason text,
  p_current_shift integer DEFAULT NULL,
  p_operational_date date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor record;
  v_wib_now timestamp := now() AT TIME ZONE 'Asia/Jakarta';
  v_cur_shift integer;
  v_cur_op_date date;
  v_next_shift integer;
  v_next_op_date date;
  v_out record;
  v_wo record;
  v_item_code text;
  v_item_title text;
  v_ho_code text;
  v_event_type text;
  v_tech_ids uuid[];
  v_t record;
  v_recorded_tech integer := 0;
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak untuk melaporkan kendala Outstanding.';
  END IF;

  IF p_item_type NOT IN ('ACTIVITY', 'WO') THEN
    RAISE EXCEPTION 'Tipe item Outstanding tidak valid: %', p_item_type;
  END IF;

  IF p_action NOT IN ('OPER_NEXT_SHIFT', 'RESCHEDULE_ADMIN') THEN
    RAISE EXCEPTION 'Tindakan eskalasi harus OPER_NEXT_SHIFT atau RESCHEDULE_ADMIN.';
  END IF;

  IF length(trim(COALESCE(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'Alasan Tidak Bisa Dikerjakan wajib diisi minimal 3 karakter.';
  END IF;

  SELECT id, username, full_name INTO v_actor
  FROM public.users
  WHERE id = public.get_current_app_user_id()
  LIMIT 1;

  v_cur_shift := CASE
    WHEN p_current_shift BETWEEN 1 AND 3 THEN p_current_shift
    WHEN EXTRACT(HOUR FROM v_wib_now) >= 7 AND EXTRACT(HOUR FROM v_wib_now) < 15 THEN 1
    WHEN EXTRACT(HOUR FROM v_wib_now) >= 15 AND EXTRACT(HOUR FROM v_wib_now) < 23 THEN 2
    ELSE 3
  END;

  v_cur_op_date := COALESCE(
    p_operational_date,
    CASE WHEN v_cur_shift = 3 AND EXTRACT(HOUR FROM v_wib_now) < 7 THEN (v_wib_now::date - interval '1 day')::date ELSE v_wib_now::date END
  );

  v_next_shift := CASE v_cur_shift WHEN 1 THEN 2 WHEN 2 THEN 3 ELSE 1 END;
  v_next_op_date := CASE WHEN v_cur_shift = 3 THEN (v_cur_op_date + interval '1 day')::date ELSE v_cur_op_date END;
  v_event_type := CASE WHEN p_action = 'OPER_NEXT_SHIFT' THEN 'EXCUSED_OPER' ELSE 'EXCUSED_RESCHEDULE' END;

  IF p_item_type = 'ACTIVITY' THEN
    SELECT * INTO v_out
    FROM public.activity_outstandings
    WHERE id = p_item_id
    FOR UPDATE;

    IF v_out.id IS NULL OR v_out.status <> 'Open' THEN
      RAISE EXCEPTION 'Item Outstanding Activity tidak ditemukan atau sudah selesai.';
    END IF;

    v_item_code := v_out.outstanding_code;
    v_item_title := COALESCE(NULLIF(v_out.title, ''), v_out.outstanding_code);

    IF p_action = 'OPER_NEXT_SHIFT' THEN
      UPDATE public.activity_outstandings
      SET target_shift = v_next_shift,
          target_operational_date = v_next_op_date,
          escalation_status = 'HANDOVER_NEXT',
          escalation_reason = trim(p_reason),
          escalation_action = p_action,
          escalated_by = v_actor.id,
          escalated_by_name = v_actor.full_name,
          escalated_at = now(),
          kpi_excused_flag = false, -- reset untuk shift baru yang menerima operan; shift lama sudah excused di KPI events
          kpi_penalty_flag = false,
          missed_at = NULL,
          updated_at = now()
      WHERE id = v_out.id;

      UPDATE public.shift_handovers
      SET is_active_banner = false, updated_at = now()
      WHERE is_active_banner = true AND (outstanding_ids ? v_out.id::text OR id = v_out.source_handover_id);

      v_ho_code := 'ST-OPR-' || to_char(v_wib_now, 'YYYYMMDDHH24MISS') || '-' || lpad((floor(random() * 90 + 10))::int::text, 2, '0');
      INSERT INTO public.shift_handovers (
        handover_code, tanggal, shift, nama_shift, from_shift, to_shift,
        dari_user_id, dari_nama, dari_username,
        catatan, hal_penting, outstanding_ids,
        is_auto_generated, is_active_banner, status
      ) VALUES (
        v_ho_code, v_cur_op_date, v_cur_shift,
        format('Oper Shift %s -> Shift %s', v_cur_shift, v_next_shift),
        v_cur_shift, v_next_shift,
        v_actor.id, v_actor.full_name, v_actor.username,
        format('[Oper Shift %s -> %s] %s: %s', v_cur_shift, v_next_shift, v_item_code, trim(p_reason)),
        format('Kendala dari %s (%s)', v_item_code, v_item_title),
        jsonb_build_array(v_out.id),
        false, true, 'Menunggu Serah Terima'
      );

      INSERT INTO public.notifications (
        target_audience, judul, pesan, tautan_modul, ref_id, tipe, created_by
      ) VALUES (
        jsonb_build_array('super_admin', 'admin', 'koordinator', 'teknisi'),
        format('Oper Shift %s -> %s · %s', v_cur_shift, v_next_shift, v_item_code),
        format('%s mengoper %s ke Shift %s. Alasan: %s', v_actor.full_name, v_item_code, v_next_shift, left(trim(p_reason), 160)),
        'outstanding_activity', v_item_code, 'waspada', v_actor.id
      );
    ELSE
      UPDATE public.activity_outstandings
      SET escalation_status = 'WAITING_ADMIN_RESCHEDULE',
          escalation_reason = trim(p_reason),
          escalation_action = p_action,
          escalated_by = v_actor.id,
          escalated_by_name = v_actor.full_name,
          escalated_at = now(),
          kpi_excused_flag = true,
          kpi_penalty_flag = false,
          missed_at = NULL,
          updated_at = now()
      WHERE id = v_out.id;

      INSERT INTO public.notifications (
        target_audience, judul, pesan, tautan_modul, ref_id, tipe, created_by
      ) VALUES (
        jsonb_build_array('super_admin', 'admin', 'koordinator'),
        format('Butuh Reschedule Admin · %s', v_item_code),
        format('%s melaporkan kendala %s: %s', v_actor.full_name, v_item_code, left(trim(p_reason), 160)),
        'outstanding_activity', v_item_code, 'kritis', v_actor.id
      );
    END IF;
  ELSE
    -- p_item_type = 'WO'
    SELECT * INTO v_wo
    FROM public.work_orders
    WHERE id = p_item_id
    FOR UPDATE;

    IF v_wo.id IS NULL OR v_wo.status IN ('Done', 'Verified', 'Cancelled', 'DRAFT') THEN
      RAISE EXCEPTION 'Work Order tidak ditemukan atau sudah selesai/ditutup.';
    END IF;

    v_item_code := v_wo.wo_number;
    v_item_title := left(COALESCE(NULLIF(v_wo.problem_description, ''), v_wo.wo_number), 100);

    IF p_action = 'OPER_NEXT_SHIFT' THEN
      UPDATE public.work_orders
      SET target_shift = v_next_shift,
          target_operational_date = v_next_op_date,
          escalation_status = 'HANDOVER_NEXT',
          escalation_reason = trim(p_reason),
          escalation_action = p_action,
          escalated_by = v_actor.id,
          escalated_by_name = v_actor.full_name,
          escalated_at = now(),
          kpi_excused_flag = false,
          kpi_penalty_flag = false,
          missed_at = NULL,
          updated_at = now()
      WHERE id = v_wo.id;

      INSERT INTO public.notifications (
        target_audience, judul, pesan, tautan_modul, ref_id, tipe, created_by
      ) VALUES (
        jsonb_build_array('super_admin', 'admin', 'koordinator', 'teknisi'),
        format('Oper Shift %s -> %s · %s', v_cur_shift, v_next_shift, v_item_code),
        format('%s mengoper %s ke Shift %s. Alasan: %s', v_actor.full_name, v_item_code, v_next_shift, left(trim(p_reason), 160)),
        'outstanding_wo', v_item_code, 'waspada', v_actor.id
      );
    ELSE
      UPDATE public.work_orders
      SET escalation_status = 'WAITING_ADMIN_RESCHEDULE',
          escalation_reason = trim(p_reason),
          escalation_action = p_action,
          escalated_by = v_actor.id,
          escalated_by_name = v_actor.full_name,
          escalated_at = now(),
          kpi_excused_flag = true,
          kpi_penalty_flag = false,
          missed_at = NULL,
          updated_at = now()
      WHERE id = v_wo.id;

      INSERT INTO public.notifications (
        target_audience, judul, pesan, tautan_modul, ref_id, tipe, created_by
      ) VALUES (
        jsonb_build_array('super_admin', 'admin', 'koordinator'),
        format('Butuh Reschedule Admin · %s', v_item_code),
        format('%s melaporkan kendala %s: %s', v_actor.full_name, v_item_code, left(trim(p_reason), 160)),
        'outstanding_wo', v_item_code, 'kritis', v_actor.id
      );
    END IF;
  END IF;

  -- Catat KPI Event EXCUSED (tidak mengurangi skor KPI teknisi shift berjalan)
  SELECT technician_ids INTO v_tech_ids
  FROM public.shift_active_sessions
  WHERE operational_date = v_cur_op_date
    AND shift_code = ('SHIFT_' || v_cur_shift)
  LIMIT 1;

  IF v_tech_ids IS NOT NULL AND array_length(v_tech_ids, 1) > 0 THEN
    FOR v_t IN
      SELECT id, user_id, nama
      FROM public.technicians
      WHERE id = ANY(v_tech_ids)
    LOOP
      INSERT INTO public.technician_kpi_events (
        item_type, item_id, item_code, operational_date, shift,
        technician_id, user_id, technician_name,
        event_type, kpi_penalty_flag, kpi_score_delta, reason, target_next_shift, created_by
      ) VALUES (
        p_item_type, p_item_id, v_item_code, v_cur_op_date, v_cur_shift,
        v_t.id, v_t.user_id, v_t.nama,
        v_event_type, false, 0, trim(p_reason),
        CASE WHEN p_action = 'OPER_NEXT_SHIFT' THEN v_next_shift ELSE NULL END,
        v_actor.id
      )
      ON CONFLICT DO NOTHING;
      v_recorded_tech := v_recorded_tech + 1;
    END LOOP;
  END IF;

  IF v_recorded_tech = 0 THEN
    INSERT INTO public.technician_kpi_events (
      item_type, item_id, item_code, operational_date, shift,
      technician_id, user_id, technician_name,
      event_type, kpi_penalty_flag, kpi_score_delta, reason, target_next_shift, created_by
    ) VALUES (
      p_item_type, p_item_id, v_item_code, v_cur_op_date, v_cur_shift,
      NULL, v_actor.id, v_actor.full_name,
      v_event_type, false, 0, trim(p_reason),
      CASE WHEN p_action = 'OPER_NEXT_SHIFT' THEN v_next_shift ELSE NULL END,
      v_actor.id
    )
    ON CONFLICT DO NOTHING;
  END IF;

  RETURN jsonb_build_object(
    'item_type', p_item_type,
    'item_id', p_item_id,
    'item_code', v_item_code,
    'action', p_action,
    'next_shift', CASE WHEN p_action = 'OPER_NEXT_SHIFT' THEN v_next_shift ELSE NULL END,
    'kpi_excused', true
  );
END;
$$;

-- 5C. Sinkronisasi Item Terlewat (MISSED) -> Catat Penalti KPI Teknisi jika lewat jam selesai shift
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

  -- 1. Activity Outstandings yang spesifik ditugaskan ke Shift 1/2/3 dan belum ada keterangan
  FOR v_out IN
    SELECT *
    FROM public.activity_outstandings
    WHERE status = 'Open'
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

  -- 2. Work Orders Outstanding yang spesifik ditugaskan ke Shift 1/2/3 dan belum ada keterangan
  FOR v_wo IN
    SELECT *
    FROM public.work_orders
    WHERE status IN ('Approval', 'Open', 'In Progress', 'Waiting Part', 'Kurang TTD')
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
        AND status IN ('Approval', 'Open', 'In Progress', 'Waiting Part', 'Kurang TTD')
        AND escalation_status IN ('NONE', 'HANDOVER_NEXT', 'RESCHEDULED');

      v_cnt := 0;
      -- Prioritaskan tim sesi shift aktif, atau assigned_technician_id pada WO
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

GRANT EXECUTE ON FUNCTION public.rpc_update_wo_target_shift(uuid, integer, date, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_escalate_outstanding_item(text, uuid, text, text, integer, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_sync_missed_outstandings() TO authenticated;

COMMIT;
