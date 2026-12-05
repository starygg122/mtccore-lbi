-- ============================================================================
-- MTCCore LBI — Kebijakan RLS UPDATE Khusus Super Admin / Admin & RPC Audit
-- Edit Hasil Nilai History Monitoring (Suhu & Energi) + Indeks Performa
-- Idempoten & aman dijalankan berulang di Supabase SQL Editor.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Indeks Komposit Shift 3 & Tanggal untuk Performa Query Delta Energi
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_monitoring_logs_mode_shift_date
  ON public.monitoring_logs (mode, shift, log_date DESC, submitted_at DESC);

-- ----------------------------------------------------------------------------
-- 2. Perketat Kebijakan RLS UPDATE pada monitoring_logs & monitoring_log_details:
--    Hanya Super Admin & Admin yang diizinkan melakukan UPDATE langsung pada tabel
--    riwayat monitoring (Teknisi tetap read-only pada riwayat; pengisian reguler
--    lapangan berjalan melalui RPC SECURITY DEFINER `rpc_submit_monitoring_batch`).
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "monitoring_logs_update_ops" ON public.monitoring_logs;
DROP POLICY IF EXISTS "monitoring_logs_update_admin" ON public.monitoring_logs;
CREATE POLICY "monitoring_logs_update_admin"
  ON public.monitoring_logs FOR UPDATE TO authenticated
  USING (public.is_admin_or_super())
  WITH CHECK (public.is_admin_or_super());

DROP POLICY IF EXISTS "monitoring_log_details_update_ops" ON public.monitoring_log_details;
DROP POLICY IF EXISTS "monitoring_log_details_update_admin" ON public.monitoring_log_details;
CREATE POLICY "monitoring_log_details_update_admin"
  ON public.monitoring_log_details FOR UPDATE TO authenticated
  USING (public.is_admin_or_super())
  WITH CHECK (public.is_admin_or_super());

-- ----------------------------------------------------------------------------
-- 3. RPC Atomik `rpc_admin_edit_monitoring_detail`
--    - Khusus role `super_admin` & `admin`
--    - Lock baris dengan FOR UPDATE (anti race condition)
--    - Wajib alasan koreksi minimal 3 karakter
--    - Mencatat jejak nilai lama -> nilai baru, editor, & waktu ke `audit_logs`
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_admin_edit_monitoring_detail(
  p_detail_id uuid,
  p_value numeric DEFAULT NULL,
  p_value_text text DEFAULT NULL,
  p_status_choice text DEFAULT 'Normal',
  p_catatan text DEFAULT '',
  p_alasan_koreksi text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user record;
  v_detail record;
  v_log record;
  v_item record;
  v_alasan text;
  v_choice text;
  v_is_off boolean := false;
  v_is_out boolean := false;
  v_db_status text := 'Normal';
  v_next_val numeric := NULL;
  v_next_text text := NULL;
  v_next_note text;
  v_old_display text;
  v_new_display text;
  v_old_data jsonb;
  v_new_data jsonb;
  v_now timestamptz := now();
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin dan Admin yang dapat mengedit riwayat monitoring.';
  END IF;

  v_alasan := trim(COALESCE(p_alasan_koreksi, ''));
  IF length(v_alasan) < 3 THEN
    RAISE EXCEPTION 'Alasan koreksi (catatan edit) wajib diisi minimal 3 karakter.';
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

  SELECT d.*
  INTO v_detail
  FROM public.monitoring_log_details d
  WHERE d.id = p_detail_id
  FOR UPDATE;

  IF v_detail.id IS NULL THEN
    RAISE EXCEPTION 'Baris detail monitoring (%) tidak ditemukan.', p_detail_id;
  END IF;

  SELECT l.*
  INTO v_log
  FROM public.monitoring_logs l
  WHERE l.id = v_detail.log_id
  FOR UPDATE;

  SELECT mi.*
  INTO v_item
  FROM public.monitoring_items mi
  WHERE mi.id = v_detail.item_id;

  v_choice := trim(COALESCE(p_status_choice, 'Normal'));
  IF v_choice NOT IN ('Normal', 'Waspada', 'Bahaya', 'OFF', 'Rusak') THEN
    RAISE EXCEPTION 'Pilihan status tidak valid: %', v_choice;
  END IF;

  v_next_note := trim(COALESCE(p_catatan, ''));

  IF v_choice = 'OFF' THEN
    v_is_off := true;
    v_is_out := false;
    v_db_status := 'OFF';
    v_next_val := NULL;
    v_next_text := NULL;
  ELSIF v_choice = 'Rusak' THEN
    v_is_off := false;
    v_is_out := true;
    v_db_status := 'Bahaya';
    v_next_val := NULL;
    v_next_text := CASE
      WHEN COALESCE(v_item.code, '') LIKE 'WM\_%' ESCAPE '\' THEN 'WM Rusak'
      ELSE 'Rusak'
    END;
  ELSE
    v_is_off := false;
    v_db_status := v_choice;
    v_is_out := (v_choice = 'Bahaya');
    v_next_val := p_value;
    IF v_next_val IS NOT NULL AND COALESCE(v_item.code, '') IN ('LVL_TANKI', 'LVL_GT') THEN
      v_next_text := trim(to_char(v_next_val, 'FM999999990.##')) || '%';
    ELSE
      v_next_text := NULLIF(trim(COALESCE(p_value_text, '')), '');
    END IF;
  END IF;

  v_old_data := jsonb_build_object(
    'log_date', v_log.log_date,
    'shift', v_log.shift,
    'item_code', COALESCE(v_item.code, ''),
    'item_name', COALESCE(v_item.name, ''),
    'value', v_detail.value,
    'value_text', v_detail.value_text,
    'is_off', v_detail.is_off,
    'status_isian', v_detail.status_isian,
    'catatan', v_detail.catatan
  );

  UPDATE public.monitoring_log_details
  SET
    value = v_next_val,
    value_text = v_next_text,
    is_off = v_is_off,
    is_out_of_range = v_is_out,
    status_isian = v_db_status,
    catatan = v_next_note
  WHERE id = v_detail.id;

  UPDATE public.monitoring_logs
  SET
    is_revisi = true,
    alasan_koreksi = format('[Edit %s] %s: %s', COALESCE(v_item.name, 'Titik'), v_user.full_name, v_alasan)
  WHERE id = v_log.id;

  v_old_display := CASE
    WHEN v_detail.is_off THEN 'OFF'
    WHEN v_detail.value IS NOT NULL THEN v_detail.value::text
    ELSE COALESCE(NULLIF(v_detail.value_text, ''), v_detail.status_isian)
  END;

  v_new_display := CASE
    WHEN v_is_off THEN 'OFF'
    WHEN v_choice = 'Rusak' THEN COALESCE(v_next_text, 'Rusak')
    WHEN v_next_val IS NOT NULL THEN v_next_val::text
    ELSE COALESCE(v_next_text, v_db_status)
  END;

  v_new_data := jsonb_build_object(
    'log_date', v_log.log_date,
    'shift', v_log.shift,
    'item_code', COALESCE(v_item.code, ''),
    'item_name', COALESCE(v_item.name, ''),
    'value', v_next_val,
    'value_text', v_next_text,
    'is_off', v_is_off,
    'status_isian', v_db_status,
    'status_pilihan', v_choice,
    'catatan', v_next_note,
    'alasan_koreksi', v_alasan,
    'edited_by', v_user.full_name,
    'edited_at', v_now
  );

  INSERT INTO public.audit_logs (
    user_id, username, aksi, modul, table_name, record_id, detail, old_data, new_data
  ) VALUES (
    v_user.id,
    v_user.username,
    'EDIT_MONITORING_VALUE',
    'monitoring_suhu',
    'monitoring_log_details',
    v_detail.id::text,
    format(
      'Edit nilai %s (%s S%s): %s (%s) -> %s (%s) | Alasan: %s',
      COALESCE(v_item.name, '-'),
      v_log.log_date,
      v_log.shift,
      v_old_display,
      v_detail.status_isian,
      v_new_display,
      v_choice,
      v_alasan
    ),
    v_old_data,
    v_new_data
  );

  RETURN jsonb_build_object(
    'detail_id', v_detail.id,
    'log_id', v_log.id,
    'value', v_next_val,
    'value_text', v_next_text,
    'is_off', v_is_off,
    'status_isian', v_db_status,
    'catatan', v_next_note
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_admin_edit_monitoring_detail(uuid, numeric, text, text, text, text) TO authenticated;

COMMIT;
