-- ============================================================================
-- Migration: 20261251_pm_schedule_drag_drop_super_admin.sql
-- Tujuan:
--   1. Tambah kolom jejak audit geser jadwal ringkas pada `public.pm_plans`.
--   2. Perbaiki lookup `auth_user_id = auth.uid()` pada `rpc_soft_delete_pm_plan`
--      agar `deleted_by` selalu merujuk `public.users.id` yang valid.
--   3. Buat RPC atomik `rpc_super_admin_reschedule_pm_cell` &
--      `rpc_super_admin_undo_pm_reschedule` (KHUSUS `is_super_admin()`):
--      - Geser P/! (single-date revision ATAU ubah aturan hari seluruh seri)
--      - Geser D (update tanggal pelaksanaan History PM + audit trail)
--      - Geser PD (Plan saja, Done saja, atau Keduanya secara atomik)
--      - Mengembalikan `undo_snapshot` untuk fitur Urungkan / Undo 5 detik.
-- ============================================================================

-- 1. Kolom jejak audit geser seri jadwal pada public.pm_plans
ALTER TABLE public.pm_plans
  ADD COLUMN IF NOT EXISTS last_rescheduled_by_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS last_rescheduled_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS last_rescheduled_note text NOT NULL DEFAULT '';

-- 2. Hotfix lookup actor `public.users.id` (via auth_user_id = auth.uid()) pada rpc_soft_delete_pm_plan
CREATE OR REPLACE FUNCTION public.rpc_soft_delete_pm_plan(
  p_plan_id uuid,
  p_reason text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_plan record;
  v_user record;
  v_actor_id uuid := NULL;
  v_actor_name text := 'Admin';
  v_history_count integer := 0;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin atau Admin yang dapat menghapus Program Plan PM.';
  END IF;

  IF p_plan_id IS NULL THEN
    RAISE EXCEPTION 'ID Program Plan PM wajib diisi.';
  END IF;

  SELECT id, full_name, username
  INTO v_user
  FROM public.users
  WHERE (auth_user_id = auth.uid() OR id = auth.uid())
    AND is_active = true
  ORDER BY (auth_user_id = auth.uid()) DESC
  LIMIT 1;

  IF v_user.id IS NOT NULL THEN
    v_actor_id := v_user.id;
    v_actor_name := COALESCE(NULLIF(btrim(v_user.full_name), ''), NULLIF(btrim(v_user.username), ''), 'Admin');
  END IF;

  SELECT id, plan_code, asset_id, lokasi, mesin, frekuensi, catatan, is_deleted
  INTO v_plan
  FROM public.pm_plans
  WHERE id = p_plan_id
  FOR UPDATE;

  IF v_plan.id IS NULL THEN
    RAISE EXCEPTION 'Program Plan PM tidak ditemukan.';
  END IF;

  SELECT COUNT(*)::integer
  INTO v_history_count
  FROM public.pm_histories
  WHERE plan_id = p_plan_id;

  IF v_plan.is_deleted THEN
    RETURN jsonb_build_object(
      'deleted', true,
      'already_deleted', true,
      'plan_id', v_plan.id,
      'plan_code', v_plan.plan_code,
      'mesin', v_plan.mesin,
      'frekuensi', public.fn_normalize_pm_frequency(v_plan.frekuensi, v_plan.catatan),
      'preserved_history_count', v_history_count
    );
  END IF;

  UPDATE public.pm_plans
  SET is_deleted = true,
      is_active = false,
      deleted_at = now(),
      deleted_by = v_actor_id,
      deleted_by_name = v_actor_name,
      updated_at = now()
  WHERE id = p_plan_id;

  RETURN jsonb_build_object(
    'deleted', true,
    'already_deleted', false,
    'plan_id', v_plan.id,
    'plan_code', v_plan.plan_code,
    'mesin', v_plan.mesin,
    'frekuensi', public.fn_normalize_pm_frequency(v_plan.frekuensi, v_plan.catatan),
    'preserved_history_count', v_history_count,
    'reason', btrim(COALESCE(p_reason, ''))
  );
END;
$$;

-- 3. RPC Atomik Drag & Drop Jadwal Bulanan PM (KHUSUS SUPER ADMIN)
CREATE OR REPLACE FUNCTION public.rpc_super_admin_reschedule_pm_cell(
  p_payload jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user record;
  v_actor_id uuid := NULL;
  v_actor_name text := 'Super Admin';

  v_action text := lower(btrim(COALESCE(p_payload->>'action', '')));
  v_plan_scope text := lower(btrim(COALESCE(p_payload->>'plan_scope', 'single')));
  v_asset_id uuid;
  v_plan_id uuid;
  v_source_date date;
  v_target_date date;
  v_window_start date;
  v_window_end date;
  v_auto_date date;
  v_freq_norm text;
  v_new_hari text := btrim(COALESCE(p_payload->>'new_hari_pelaksanaan', ''));
  v_has_new_mulai boolean := (p_payload ? 'new_mulai_plan');
  v_new_mulai date := NULL;
  v_history_ids uuid[] := ARRAY[]::uuid[];

  v_asset record;
  v_plan public.pm_plans%ROWTYPE;
  v_updated_plan jsonb := NULL;
  v_existing_rev public.pm_schedule_revisions%ROWTYPE;
  v_updated_rev jsonb := NULL;
  v_new_rev_seq integer;
  v_new_rev_code text;
  v_rev_anchor_date date;

  v_hist public.pm_histories%ROWTYPE;
  v_updated_hist public.pm_histories%ROWTYPE;
  v_updated_histories jsonb := '[]'::jsonb;

  v_undo_plan jsonb := NULL;
  v_undo_revisions jsonb := '[]'::jsonb;
  v_undo_histories jsonb := '[]'::jsonb;

  v_audit_note text;
  v_series_audit_note text;
  v_need_plan_move boolean := false;
  v_need_history_move boolean := false;
BEGIN
  -- Validasi RBAC KETAT: HANYA Super Admin
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: fitur Drag & Drop jadwal PM hanya diizinkan untuk Super Admin.';
  END IF;

  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'Payload geser jadwal tidak valid.';
  END IF;

  IF v_action NOT IN ('plan_single', 'plan_series', 'done_only', 'both_pd') THEN
    RAISE EXCEPTION 'Jenis aksi geser jadwal tidak dikenali: %', v_action;
  END IF;

  IF v_plan_scope NOT IN ('single', 'series') THEN
    v_plan_scope := 'single';
  END IF;

  -- Resolve identitas Super Admin aktif
  SELECT id, full_name, username
  INTO v_user
  FROM public.users
  WHERE (auth_user_id = auth.uid() OR id = auth.uid())
    AND is_active = true
  ORDER BY (auth_user_id = auth.uid()) DESC
  LIMIT 1;

  IF v_user.id IS NULL THEN
    RAISE EXCEPTION 'Akun Super Admin tidak terverifikasi atau nonaktif.';
  END IF;

  v_actor_id := v_user.id;
  v_actor_name := COALESCE(NULLIF(btrim(v_user.full_name), ''), NULLIF(btrim(v_user.username), ''), 'Super Admin');

  -- Parse & validasi parameter inti
  BEGIN
    v_asset_id := NULLIF(btrim(COALESCE(p_payload->>'asset_id', '')), '')::uuid;
    v_source_date := NULLIF(btrim(COALESCE(p_payload->>'source_date', '')), '')::date;
    v_target_date := NULLIF(btrim(COALESCE(p_payload->>'target_date', '')), '')::date;
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'Parameter mesin atau tanggal geser jadwal tidak valid.';
  END;

  IF v_asset_id IS NULL OR v_source_date IS NULL OR v_target_date IS NULL THEN
    RAISE EXCEPTION 'Mesin, tanggal asal, dan tanggal tujuan wajib diisi.';
  END IF;

  IF v_source_date = v_target_date THEN
    RAISE EXCEPTION 'Tanggal tujuan sama dengan tanggal asal.';
  END IF;

  SELECT id, asset_name, lokasi
  INTO v_asset
  FROM public.master_assets
  WHERE id = v_asset_id;

  IF v_asset.id IS NULL THEN
    RAISE EXCEPTION 'Data mesin tidak ditemukan.';
  END IF;

  v_audit_note := format(
    'Digeser oleh %s: %s -> %s',
    v_actor_name,
    to_char(v_source_date, 'DD/MM/YYYY'),
    to_char(v_target_date, 'DD/MM/YYYY')
  );

  v_need_plan_move := v_action IN ('plan_single', 'plan_series', 'both_pd');
  v_need_history_move := v_action IN ('done_only', 'both_pd');

  -- ==========================================================================
  -- A. PERGESERAN PLAN (P / ! / bagian P dari PD)
  -- ==========================================================================
  IF v_need_plan_move THEN
    BEGIN
      v_plan_id := NULLIF(btrim(COALESCE(p_payload->>'plan_id', '')), '')::uuid;
      v_window_start := NULLIF(btrim(COALESCE(p_payload->>'window_start', '')), '')::date;
      v_window_end := NULLIF(btrim(COALESCE(p_payload->>'window_end', '')), '')::date;
      v_auto_date := NULLIF(btrim(COALESCE(p_payload->>'auto_date', '')), '')::date;
      IF v_has_new_mulai AND NULLIF(btrim(COALESCE(p_payload->>'new_mulai_plan', '')), '') IS NOT NULL THEN
        v_new_mulai := (p_payload->>'new_mulai_plan')::date;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Parameter rencana PM tidak valid.';
    END;

    IF v_plan_id IS NULL THEN
      RAISE EXCEPTION 'ID Program Plan PM wajib diisi untuk menggeser jadwal rencana.';
    END IF;

    SELECT *
    INTO v_plan
    FROM public.pm_plans
    WHERE id = v_plan_id
      AND COALESCE(is_deleted, false) = false
    FOR UPDATE;

    IF v_plan.id IS NULL THEN
      RAISE EXCEPTION 'Program Plan PM tidak ditemukan atau sudah dihapus.';
    END IF;

    -- Validasi baris mesin yang sama (cegah lintas mesin)
    IF v_plan.asset_id IS NOT NULL AND v_plan.asset_id <> v_asset_id THEN
      RAISE EXCEPTION 'Program Plan PM tidak termasuk pada mesin yang dipilih.';
    END IF;

    v_freq_norm := public.fn_normalize_pm_frequency(
      COALESCE(NULLIF(btrim(p_payload->>'frekuensi'), ''), v_plan.frekuensi),
      v_plan.catatan
    );

    -- Mode 1: Hanya tanggal ini saja (Single-date override di pm_schedule_revisions)
    IF v_action = 'plan_single' OR (v_action = 'both_pd' AND v_plan_scope = 'single') THEN
      v_window_start := COALESCE(v_window_start, v_source_date);
      v_window_end := COALESCE(v_window_end, v_source_date);
      v_rev_anchor_date := COALESCE(v_auto_date, v_source_date);
      IF v_rev_anchor_date < v_window_start OR v_rev_anchor_date > v_window_end THEN
        v_rev_anchor_date := v_window_start;
      END IF;

      SELECT *
      INTO v_existing_rev
      FROM public.pm_schedule_revisions r
      WHERE r.status_manual = 'Disetujui'
        AND (
          r.plan_id = v_plan.id
          OR r.asset_id = v_asset_id
          OR (r.asset_id IS NULL AND lower(btrim(r.mesin)) = lower(btrim(v_asset.asset_name)))
        )
        AND public.fn_normalize_pm_frequency(r.frekuensi, '') = v_freq_norm
        AND r.tgl_dalam_jendela >= v_window_start
        AND r.tgl_dalam_jendela <= v_window_end
      ORDER BY r.updated_at DESC, r.diajukan_pada DESC
      LIMIT 1
      FOR UPDATE;

      IF v_existing_rev.id IS NOT NULL THEN
        v_undo_revisions := v_undo_revisions || jsonb_build_array(
          jsonb_build_object(
            'mode', 'restore',
            'id', v_existing_rev.id,
            'tgl_revisi', v_existing_rev.tgl_revisi,
            'status_manual', v_existing_rev.status_manual,
            'alasan', v_existing_rev.alasan,
            'disetujui_oleh', v_existing_rev.disetujui_oleh,
            'tgl_persetujuan', v_existing_rev.tgl_persetujuan
          )
        );

        UPDATE public.pm_schedule_revisions
        SET plan_id = COALESCE(plan_id, v_plan.id),
            asset_id = COALESCE(asset_id, v_asset_id),
            tgl_revisi = v_target_date,
            alasan = v_audit_note,
            disetujui_oleh = v_actor_name,
            tgl_persetujuan = now(),
            updated_at = now()
        WHERE id = v_existing_rev.id
        RETURNING to_jsonb(pm_schedule_revisions.*) INTO v_updated_rev;
      ELSE
        PERFORM pg_advisory_xact_lock(hashtext('pm_rev_code_gen'));
        SELECT COALESCE(MAX((regexp_match(revision_code, '(\d+)$'))[1]::integer), 0) + 1
        INTO v_new_rev_seq
        FROM public.pm_schedule_revisions
        WHERE revision_code ~ '^REV-\d+$';
        v_new_rev_code := 'REV-' || lpad(v_new_rev_seq::text, 4, '0');

        INSERT INTO public.pm_schedule_revisions (
          revision_code, plan_id, asset_id, lokasi, mesin, frekuensi,
          tgl_dalam_jendela, tgl_revisi, status_manual, alasan,
          diajukan_oleh, disetujui_oleh, tgl_persetujuan
        ) VALUES (
          v_new_rev_code, v_plan.id, v_asset_id, v_asset.lokasi, v_asset.asset_name, v_freq_norm,
          v_rev_anchor_date, v_target_date, 'Disetujui', v_audit_note,
          v_actor_name, v_actor_name, now()
        )
        RETURNING to_jsonb(pm_schedule_revisions.*) INTO v_updated_rev;

        v_undo_revisions := v_undo_revisions || jsonb_build_array(
          jsonb_build_object(
            'mode', 'delete',
            'id', (v_updated_rev->>'id')::uuid
          )
        );
      END IF;

    -- Mode 2: Semua jadwal seri ini (ubah aturan hari pada pm_plans)
    ELSE
      IF v_new_hari = '' THEN
        RAISE EXCEPTION 'Aturan hari pelaksanaan baru wajib diisi untuk pergeseran seluruh seri.';
      END IF;

      v_undo_plan := jsonb_build_object(
        'id', v_plan.id,
        'hari_pelaksanaan', v_plan.hari_pelaksanaan,
        'mulai_plan', v_plan.mulai_plan,
        'last_rescheduled_by_name', v_plan.last_rescheduled_by_name,
        'last_rescheduled_at', v_plan.last_rescheduled_at,
        'last_rescheduled_note', v_plan.last_rescheduled_note
      );

      v_series_audit_note := format('%s (Seri: %s)', v_audit_note, v_new_hari);

      UPDATE public.pm_plans
      SET hari_pelaksanaan = v_new_hari,
          mulai_plan = CASE WHEN v_has_new_mulai THEN v_new_mulai ELSE mulai_plan END,
          last_rescheduled_by_name = v_actor_name,
          last_rescheduled_at = now(),
          last_rescheduled_note = v_series_audit_note,
          updated_at = now()
      WHERE id = v_plan.id
      RETURNING to_jsonb(pm_plans.*) INTO v_updated_plan;

      -- Jika jendela aktif sebelumnya punya revisi single-date, nonaktifkan ('Ditolak')
      -- agar tanggal jendela aktif langsung mengikuti aturan seri baru (simpan ke undo_snapshot)
      IF v_window_start IS NOT NULL AND v_window_end IS NOT NULL THEN
        FOR v_existing_rev IN
          SELECT *
          FROM public.pm_schedule_revisions r
          WHERE r.status_manual = 'Disetujui'
            AND (
              r.plan_id = v_plan.id
              OR r.asset_id = v_asset_id
              OR (r.asset_id IS NULL AND lower(btrim(r.mesin)) = lower(btrim(v_asset.asset_name)))
            )
            AND public.fn_normalize_pm_frequency(r.frekuensi, '') = v_freq_norm
            AND r.tgl_dalam_jendela >= v_window_start
            AND r.tgl_dalam_jendela <= v_window_end
          FOR UPDATE
        LOOP
          v_undo_revisions := v_undo_revisions || jsonb_build_array(
            jsonb_build_object(
              'mode', 'restore',
              'id', v_existing_rev.id,
              'tgl_revisi', v_existing_rev.tgl_revisi,
              'status_manual', v_existing_rev.status_manual,
              'alasan', v_existing_rev.alasan,
              'disetujui_oleh', v_existing_rev.disetujui_oleh,
              'tgl_persetujuan', v_existing_rev.tgl_persetujuan
            )
          );

          UPDATE public.pm_schedule_revisions
          SET status_manual = 'Ditolak',
              alasan = v_series_audit_note || ' [Digantikan aturan seri]',
              disetujui_oleh = v_actor_name,
              tgl_persetujuan = now(),
              updated_at = now()
          WHERE id = v_existing_rev.id;
        END LOOP;
      END IF;
    END IF;
  END IF;

  -- ==========================================================================
  -- B. PERGESERAN REALISASI / HISTORY PM (D / bagian D dari PD)
  -- ==========================================================================
  IF v_need_history_move THEN
    IF p_payload ? 'history_ids' AND jsonb_typeof(p_payload->'history_ids') = 'array' THEN
      SELECT COALESCE(array_agg((el #>> '{}')::uuid), ARRAY[]::uuid[])
      INTO v_history_ids
      FROM jsonb_array_elements(p_payload->'history_ids') el
      WHERE (el #>> '{}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    END IF;

    IF array_length(v_history_ids, 1) IS NULL THEN
      RAISE EXCEPTION 'Data History PM yang akan digeser tidak ditemukan.';
    END IF;

    FOR v_hist IN
      SELECT *
      FROM public.pm_histories
      WHERE id = ANY(v_history_ids)
        AND COALESCE(status, 'SUBMITTED') <> 'DRAFT'
      FOR UPDATE
    LOOP
      -- Validasi baris mesin yang sama (cegah lintas mesin)
      IF v_hist.asset_id IS NOT NULL AND v_hist.asset_id <> v_asset_id THEN
        RAISE EXCEPTION 'History PM (%) tidak termasuk pada mesin yang dipilih.', v_hist.history_code;
      END IF;

      v_undo_histories := v_undo_histories || jsonb_build_array(
        jsonb_build_object(
          'id', v_hist.id,
          'tanggal', v_hist.tanggal,
          'masuk_periode', v_hist.masuk_periode,
          'edited_by', v_hist.edited_by,
          'edited_by_name', v_hist.edited_by_name,
          'edited_at', v_hist.edited_at,
          'edit_reason', v_hist.edit_reason
        )
      );

      UPDATE public.pm_histories
      SET tanggal = v_target_date,
          masuk_periode = to_char(v_target_date, 'YYYY-MM-DD'),
          edited_by = v_actor_id,
          edited_by_name = v_actor_name,
          edited_at = now(),
          edit_reason = v_audit_note,
          updated_at = now()
      WHERE id = v_hist.id
      RETURNING * INTO v_updated_hist;

      v_updated_histories := v_updated_histories || jsonb_build_array(to_jsonb(v_updated_hist));
    END LOOP;

    IF jsonb_array_length(v_updated_histories) = 0 THEN
      RAISE EXCEPTION 'Tidak ada baris History PM valid yang dapat diperbarui.';
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'action', v_action,
    'plan_scope', v_plan_scope,
    'actor_name', v_actor_name,
    'audit_note', COALESCE(v_series_audit_note, v_audit_note),
    'updated_plan', v_updated_plan,
    'updated_revision', v_updated_rev,
    'updated_histories', v_updated_histories,
    'undo_snapshot', jsonb_build_object(
      'plan', v_undo_plan,
      'revisions', v_undo_revisions,
      'histories', v_undo_histories
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_super_admin_reschedule_pm_cell(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_super_admin_reschedule_pm_cell(jsonb) TO authenticated;

-- 4. RPC Atomik Undo Drag & Drop Jadwal Bulanan PM (KHUSUS SUPER ADMIN)
CREATE OR REPLACE FUNCTION public.rpc_super_admin_undo_pm_reschedule(
  p_snapshot jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_plan_snap jsonb;
  v_rev_item jsonb;
  v_hist_item jsonb;
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: fitur Undo geser jadwal PM hanya diizinkan untuk Super Admin.';
  END IF;

  IF p_snapshot IS NULL OR jsonb_typeof(p_snapshot) <> 'object' THEN
    RAISE EXCEPTION 'Snapshot Undo tidak valid.';
  END IF;

  -- 1. Restore pm_plans (jika sebelumnya mode plan_series)
  v_plan_snap := p_snapshot->'plan';
  IF v_plan_snap IS NOT NULL AND jsonb_typeof(v_plan_snap) = 'object' AND v_plan_snap->>'id' IS NOT NULL THEN
    UPDATE public.pm_plans
    SET hari_pelaksanaan = COALESCE(v_plan_snap->>'hari_pelaksanaan', ''),
        mulai_plan = NULLIF(btrim(COALESCE(v_plan_snap->>'mulai_plan', '')), '')::date,
        last_rescheduled_by_name = COALESCE(v_plan_snap->>'last_rescheduled_by_name', ''),
        last_rescheduled_at = NULLIF(btrim(COALESCE(v_plan_snap->>'last_rescheduled_at', '')), '')::timestamptz,
        last_rescheduled_note = COALESCE(v_plan_snap->>'last_rescheduled_note', ''),
        updated_at = now()
    WHERE id = (v_plan_snap->>'id')::uuid;
  END IF;

  -- 2. Restore / hapus pm_schedule_revisions
  IF p_snapshot ? 'revisions' AND jsonb_typeof(p_snapshot->'revisions') = 'array' THEN
    FOR v_rev_item IN SELECT * FROM jsonb_array_elements(p_snapshot->'revisions')
    LOOP
      IF (v_rev_item->>'mode') = 'delete' AND v_rev_item->>'id' IS NOT NULL THEN
        DELETE FROM public.pm_schedule_revisions
        WHERE id = (v_rev_item->>'id')::uuid;
      ELSIF (v_rev_item->>'mode') = 'restore' AND v_rev_item->>'id' IS NOT NULL THEN
        UPDATE public.pm_schedule_revisions
        SET tgl_revisi = (v_rev_item->>'tgl_revisi')::date,
            status_manual = COALESCE(v_rev_item->>'status_manual', 'Disetujui'),
            alasan = COALESCE(v_rev_item->>'alasan', ''),
            disetujui_oleh = COALESCE(v_rev_item->>'disetujui_oleh', ''),
            tgl_persetujuan = NULLIF(btrim(COALESCE(v_rev_item->>'tgl_persetujuan', '')), '')::timestamptz,
            updated_at = now()
        WHERE id = (v_rev_item->>'id')::uuid;
      END IF;
    END LOOP;
  END IF;

  -- 3. Restore pm_histories
  IF p_snapshot ? 'histories' AND jsonb_typeof(p_snapshot->'histories') = 'array' THEN
    FOR v_hist_item IN SELECT * FROM jsonb_array_elements(p_snapshot->'histories')
    LOOP
      IF v_hist_item->>'id' IS NOT NULL THEN
        UPDATE public.pm_histories
        SET tanggal = (v_hist_item->>'tanggal')::date,
            masuk_periode = COALESCE(v_hist_item->>'masuk_periode', ''),
            edited_by = NULLIF(btrim(COALESCE(v_hist_item->>'edited_by', '')), '')::uuid,
            edited_by_name = COALESCE(v_hist_item->>'edited_by_name', ''),
            edited_at = NULLIF(btrim(COALESCE(v_hist_item->>'edited_at', '')), '')::timestamptz,
            edit_reason = COALESCE(v_hist_item->>'edit_reason', ''),
            updated_at = now()
        WHERE id = (v_hist_item->>'id')::uuid;
      END IF;
    END LOOP;
  END IF;

  RETURN jsonb_build_object('ok', true, 'restored', true);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_super_admin_undo_pm_reschedule(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_super_admin_undo_pm_reschedule(jsonb) TO authenticated;

-- Reload PostgREST schema cache
NOTIFY pgrst, 'reload schema';
