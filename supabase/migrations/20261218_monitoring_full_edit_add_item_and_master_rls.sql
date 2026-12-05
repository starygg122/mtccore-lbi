-- ============================================================================
-- MTCCore LBI — Pembaruan Full Edit & Tambah Item Susulan History Monitoring
-- serta Kebijakan RLS Admin/Super Admin untuk Master Titik (`monitoring_items`)
-- Idempoten & aman dijalankan berulang di Supabase SQL Editor.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Kebijakan RLS INSERT & UPDATE Khusus Super Admin / Admin:
--    - monitoring_logs & monitoring_log_details: INSERT operasional/admin,
--      UPDATE khusus super_admin & admin.
--    - monitoring_items: INSERT & UPDATE oleh super_admin & admin,
--      DELETE khusus super_admin.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "monitoring_logs_insert_ops" ON public.monitoring_logs;
CREATE POLICY "monitoring_logs_insert_ops"
  ON public.monitoring_logs FOR INSERT TO authenticated
  WITH CHECK (public.is_operational_role() OR public.is_admin_or_super());

DROP POLICY IF EXISTS "monitoring_logs_update_ops" ON public.monitoring_logs;
DROP POLICY IF EXISTS "monitoring_logs_update_admin" ON public.monitoring_logs;
CREATE POLICY "monitoring_logs_update_admin"
  ON public.monitoring_logs FOR UPDATE TO authenticated
  USING (public.is_admin_or_super())
  WITH CHECK (public.is_admin_or_super());

DROP POLICY IF EXISTS "monitoring_log_details_insert_ops" ON public.monitoring_log_details;
CREATE POLICY "monitoring_log_details_insert_ops"
  ON public.monitoring_log_details FOR INSERT TO authenticated
  WITH CHECK (public.is_operational_role() OR public.is_admin_or_super());

DROP POLICY IF EXISTS "monitoring_log_details_update_ops" ON public.monitoring_log_details;
DROP POLICY IF EXISTS "monitoring_log_details_update_admin" ON public.monitoring_log_details;
CREATE POLICY "monitoring_log_details_update_admin"
  ON public.monitoring_log_details FOR UPDATE TO authenticated
  USING (public.is_admin_or_super())
  WITH CHECK (public.is_admin_or_super());

DROP POLICY IF EXISTS "monitoring_items_write_super_admin" ON public.monitoring_items;
DROP POLICY IF EXISTS "monitoring_items_insert_admin" ON public.monitoring_items;
DROP POLICY IF EXISTS "monitoring_items_update_admin" ON public.monitoring_items;
DROP POLICY IF EXISTS "monitoring_items_delete_super_admin" ON public.monitoring_items;

CREATE POLICY "monitoring_items_insert_admin"
  ON public.monitoring_items FOR INSERT TO authenticated
  WITH CHECK (public.is_admin_or_super());

CREATE POLICY "monitoring_items_update_admin"
  ON public.monitoring_items FOR UPDATE TO authenticated
  USING (public.is_admin_or_super())
  WITH CHECK (public.is_admin_or_super());

CREATE POLICY "monitoring_items_delete_super_admin"
  ON public.monitoring_items FOR DELETE TO authenticated
  USING (public.is_super_admin());

-- ----------------------------------------------------------------------------
-- 2. Perbarui rpc_reorder_monitoring_items agar Admin & Super Admin dapat
--    mengatur urutan titik dari Setting Master Titik
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_reorder_monitoring_items(
  p_ordered_ids uuid[]
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin dan Admin yang dapat mengatur urutan titik monitoring.';
  END IF;

  IF p_ordered_ids IS NULL OR array_length(p_ordered_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'Daftar urutan item tidak boleh kosong.';
  END IF;

  UPDATE public.monitoring_items AS mi
  SET sort_order = ord.pos,
      updated_at = now()
  FROM unnest(p_ordered_ids) WITH ORDINALITY AS ord(item_id, pos)
  WHERE mi.id = ord.item_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_reorder_monitoring_items(uuid[]) TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. Upgrade `rpc_admin_edit_monitoring_detail`
--    Mendukung edit Tanggal, Shift (1/2/3), Titik/Item, Nilai, Status, Catatan
--    serta deteksi konflik (Titik + Tanggal + Shift) + Audit Log lengkap.
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.rpc_admin_edit_monitoring_detail(uuid, numeric, text, text, text, text);
DROP FUNCTION IF EXISTS public.rpc_admin_edit_monitoring_detail(uuid, numeric, text, text, text, text, date, integer, uuid, boolean);

CREATE OR REPLACE FUNCTION public.rpc_admin_edit_monitoring_detail(
  p_detail_id uuid,
  p_value numeric DEFAULT NULL,
  p_value_text text DEFAULT NULL,
  p_status_choice text DEFAULT 'Normal',
  p_catatan text DEFAULT '',
  p_alasan_koreksi text DEFAULT '',
  p_target_log_date date DEFAULT NULL,
  p_target_shift integer DEFAULT NULL,
  p_target_item_id uuid DEFAULT NULL,
  p_overwrite_conflict boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user record;
  v_detail record;
  v_orig_log record;
  v_orig_item record;
  v_dest_date date;
  v_dest_shift integer;
  v_dest_item_id uuid;
  v_dest_item record;
  v_dest_log_id uuid;
  v_conflict record;
  v_overwrote_conflict boolean := false;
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
  v_batch_code text;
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
  INTO v_orig_log
  FROM public.monitoring_logs l
  WHERE l.id = v_detail.log_id
  FOR UPDATE;

  SELECT mi.*
  INTO v_orig_item
  FROM public.monitoring_items mi
  WHERE mi.id = v_detail.item_id;

  v_dest_date := COALESCE(p_target_log_date, v_orig_log.log_date);
  v_dest_shift := COALESCE(p_target_shift, v_orig_log.shift);
  v_dest_item_id := COALESCE(p_target_item_id, v_detail.item_id);

  IF v_dest_shift < 1 OR v_dest_shift > 3 THEN
    RAISE EXCEPTION 'Nomor shift tidak valid (harus Shift 1, 2, atau 3): %', v_dest_shift;
  END IF;

  SELECT mi.*
  INTO v_dest_item
  FROM public.monitoring_items mi
  WHERE mi.id = v_dest_item_id;

  IF v_dest_item.id IS NULL THEN
    RAISE EXCEPTION 'Titik monitoring tujuan (%) tidak ditemukan.', v_dest_item_id;
  END IF;

  -- Resolve destination batch header (monitoring_logs)
  IF v_dest_date = v_orig_log.log_date AND v_dest_shift = v_orig_log.shift THEN
    v_dest_log_id := v_orig_log.id;
  ELSE
    v_batch_code := 'B' || to_char(v_dest_date, 'YYYYMMDD') || '-S' || v_dest_shift::text || '-ED';
    INSERT INTO public.monitoring_logs (
      log_date, shift, submitted_by, submitted_by_user_id, submitted_at,
      mode, batch_code, versi_jadwal, is_revisi, alasan_koreksi, catatan, source_type
    ) VALUES (
      v_dest_date, v_dest_shift, v_user.full_name, v_user.id, v_now,
      'Normal', v_batch_code, 1, true,
      format('[Edit %s] %s: %s', v_dest_item.name, v_user.full_name, v_alasan),
      'Sesi dibuat otomatis dari Edit History',
      COALESCE(v_orig_log.source_type, 'Input Monitoring Web')
    )
    ON CONFLICT (log_date, shift) WHERE mode = 'Normal'
    DO UPDATE SET
      is_revisi = true,
      alasan_koreksi = format('[Edit %s] %s: %s', v_dest_item.name, v_user.full_name, v_alasan)
    RETURNING id INTO v_dest_log_id;
  END IF;

  -- Cek konflik kombinasi (Titik + Tanggal + Shift) tujuan
  SELECT d.*
  INTO v_conflict
  FROM public.monitoring_log_details d
  WHERE d.log_id = v_dest_log_id
    AND d.item_id = v_dest_item_id
    AND d.id <> v_detail.id
  FOR UPDATE
  LIMIT 1;

  IF v_conflict.id IS NOT NULL AND NOT COALESCE(p_overwrite_conflict, false) THEN
    RETURN jsonb_build_object(
      'conflict', true,
      'conflict_detail_id', v_conflict.id,
      'existing_value', v_conflict.value,
      'existing_value_text', v_conflict.value_text,
      'existing_status', v_conflict.status_isian,
      'dest_log_date', v_dest_date,
      'dest_shift', v_dest_shift,
      'dest_item_name', v_dest_item.name
    );
  END IF;

  IF v_conflict.id IS NOT NULL AND COALESCE(p_overwrite_conflict, false) THEN
    DELETE FROM public.monitoring_log_details WHERE id = v_conflict.id;
    v_overwrote_conflict := true;
  END IF;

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
      WHEN COALESCE(v_dest_item.code, '') LIKE 'WM\_%' ESCAPE '\' THEN 'WM Rusak'
      ELSE 'Rusak'
    END;
  ELSE
    v_is_off := false;
    v_db_status := v_choice;
    v_is_out := (v_choice = 'Bahaya');
    v_next_val := p_value;
    IF v_next_val IS NOT NULL AND COALESCE(v_dest_item.code, '') IN ('LVL_TANKI', 'LVL_GT') THEN
      v_next_text := trim(to_char(v_next_val, 'FM999999990.##')) || '%';
    ELSE
      v_next_text := NULLIF(trim(COALESCE(p_value_text, '')), '');
    END IF;
  END IF;

  v_old_data := jsonb_build_object(
    'log_id', v_orig_log.id,
    'log_date', v_orig_log.log_date,
    'shift', v_orig_log.shift,
    'item_id', v_orig_item.id,
    'item_code', COALESCE(v_orig_item.code, ''),
    'item_name', COALESCE(v_orig_item.name, ''),
    'value', v_detail.value,
    'value_text', v_detail.value_text,
    'is_off', v_detail.is_off,
    'status_isian', v_detail.status_isian,
    'catatan', v_detail.catatan
  );

  UPDATE public.monitoring_log_details
  SET
    log_id = v_dest_log_id,
    item_id = v_dest_item_id,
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
    alasan_koreksi = format('[Edit %s] %s: %s', COALESCE(v_dest_item.name, 'Titik'), v_user.full_name, v_alasan)
  WHERE id = v_dest_log_id;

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
    'log_id', v_dest_log_id,
    'log_date', v_dest_date,
    'shift', v_dest_shift,
    'item_id', v_dest_item.id,
    'item_code', COALESCE(v_dest_item.code, ''),
    'item_name', COALESCE(v_dest_item.name, ''),
    'value', v_next_val,
    'value_text', v_next_text,
    'is_off', v_is_off,
    'status_isian', v_db_status,
    'status_pilihan', v_choice,
    'catatan', v_next_note,
    'overwrote_conflict', v_overwrote_conflict,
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
      'Edit History %s (%s S%s): %s [%s] -> %s (%s S%s): %s [%s]%s | Alasan: %s',
      COALESCE(v_orig_item.name, '-'),
      v_orig_log.log_date,
      v_orig_log.shift,
      v_old_display,
      v_detail.status_isian,
      COALESCE(v_dest_item.name, '-'),
      v_dest_date,
      v_dest_shift,
      v_new_display,
      v_choice,
      CASE WHEN v_overwrote_conflict THEN ' [Timpa Duplikat]' ELSE '' END,
      v_alasan
    ),
    v_old_data,
    v_new_data
  );

  RETURN jsonb_build_object(
    'conflict', false,
    'detail_id', v_detail.id,
    'log_id', v_dest_log_id,
    'item_id', v_dest_item_id,
    'log_date', v_dest_date,
    'shift', v_dest_shift,
    'value', v_next_val,
    'value_text', v_next_text,
    'is_off', v_is_off,
    'status_isian', v_db_status,
    'catatan', v_next_note
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_admin_edit_monitoring_detail(uuid, numeric, text, text, text, text, date, integer, uuid, boolean) TO authenticated;

-- ----------------------------------------------------------------------------
-- 4. RPC Atomik `rpc_admin_add_monitoring_detail` ("+ Tambah Item" Susulan)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_admin_add_monitoring_detail(
  p_log_date date,
  p_shift integer,
  p_item_id uuid,
  p_value numeric DEFAULT NULL,
  p_value_text text DEFAULT NULL,
  p_status_choice text DEFAULT 'Normal',
  p_catatan text DEFAULT '',
  p_alasan_koreksi text DEFAULT '',
  p_overwrite_conflict boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user record;
  v_item record;
  v_log_id uuid;
  v_existing record;
  v_new_detail_id uuid;
  v_alasan text;
  v_choice text;
  v_is_off boolean := false;
  v_is_out boolean := false;
  v_db_status text := 'Normal';
  v_next_val numeric := NULL;
  v_next_text text := NULL;
  v_next_note text;
  v_batch_code text;
  v_new_display text;
  v_now timestamptz := now();
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin dan Admin yang dapat menambah item susulan.';
  END IF;

  IF p_log_date IS NULL THEN
    RAISE EXCEPTION 'Tanggal monitoring wajib diisi.';
  END IF;

  IF p_shift < 1 OR p_shift > 3 THEN
    RAISE EXCEPTION 'Shift tidak valid: %', p_shift;
  END IF;

  v_alasan := trim(COALESCE(p_alasan_koreksi, ''));
  IF length(v_alasan) < 3 THEN
    RAISE EXCEPTION 'Alasan penambahan susulan wajib diisi minimal 3 karakter.';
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

  SELECT mi.*
  INTO v_item
  FROM public.monitoring_items mi
  WHERE mi.id = p_item_id;

  IF v_item.id IS NULL THEN
    RAISE EXCEPTION 'Titik monitoring (%) tidak ditemukan.', p_item_id;
  END IF;

  v_batch_code := 'B' || to_char(p_log_date, 'YYYYMMDD') || '-S' || p_shift::text || '-ADD';

  INSERT INTO public.monitoring_logs (
    log_date, shift, submitted_by, submitted_by_user_id, submitted_at,
    mode, batch_code, versi_jadwal, is_revisi, alasan_koreksi, catatan, source_type
  ) VALUES (
    p_log_date, p_shift, v_user.full_name, v_user.id, v_now,
    'Normal', v_batch_code, 1, true,
    format('[Tambah %s] %s: %s', v_item.name, v_user.full_name, v_alasan),
    'Penambahan item susulan',
    'Input Monitoring Web'
  )
  ON CONFLICT (log_date, shift) WHERE mode = 'Normal'
  DO UPDATE SET
    is_revisi = true,
    alasan_koreksi = format('[Tambah %s] %s: %s', v_item.name, v_user.full_name, v_alasan)
  RETURNING id INTO v_log_id;

  SELECT d.*
  INTO v_existing
  FROM public.monitoring_log_details d
  WHERE d.log_id = v_log_id
    AND d.item_id = v_item.id
  FOR UPDATE
  LIMIT 1;

  IF v_existing.id IS NOT NULL AND NOT COALESCE(p_overwrite_conflict, false) THEN
    RETURN jsonb_build_object(
      'conflict', true,
      'conflict_detail_id', v_existing.id,
      'existing_value', v_existing.value,
      'existing_value_text', v_existing.value_text,
      'existing_status', v_existing.status_isian,
      'dest_log_date', p_log_date,
      'dest_shift', p_shift,
      'dest_item_name', v_item.name
    );
  END IF;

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

  IF v_existing.id IS NOT NULL THEN
    UPDATE public.monitoring_log_details
    SET
      value = v_next_val,
      value_text = v_next_text,
      is_off = v_is_off,
      is_out_of_range = v_is_out,
      status_isian = v_db_status,
      catatan = v_next_note
    WHERE id = v_existing.id
    RETURNING id INTO v_new_detail_id;
  ELSE
    INSERT INTO public.monitoring_log_details (
      log_id, item_id, value, value_text, is_off,
      photo_url, photo_path, is_out_of_range, status_isian, catatan
    ) VALUES (
      v_log_id, v_item.id, v_next_val, v_next_text, v_is_off,
      NULL, NULL, v_is_out, v_db_status, v_next_note
    )
    RETURNING id INTO v_new_detail_id;
  END IF;

  v_new_display := CASE
    WHEN v_is_off THEN 'OFF'
    WHEN v_choice = 'Rusak' THEN COALESCE(v_next_text, 'Rusak')
    WHEN v_next_val IS NOT NULL THEN v_next_val::text
    ELSE COALESCE(v_next_text, v_db_status)
  END;

  INSERT INTO public.audit_logs (
    user_id, username, aksi, modul, table_name, record_id, detail, new_data
  ) VALUES (
    v_user.id,
    v_user.username,
    'ADD_MONITORING_ITEM',
    'monitoring_suhu',
    'monitoring_log_details',
    v_new_detail_id::text,
    format(
      'Tambah item susulan %s (%s S%s): %s [%s] | Alasan: %s',
      v_item.name,
      p_log_date,
      p_shift,
      v_new_display,
      v_choice,
      v_alasan
    ),
    jsonb_build_object(
      'log_id', v_log_id,
      'log_date', p_log_date,
      'shift', p_shift,
      'item_id', v_item.id,
      'item_code', v_item.code,
      'item_name', v_item.name,
      'value', v_next_val,
      'value_text', v_next_text,
      'is_off', v_is_off,
      'status_isian', v_db_status,
      'catatan', v_next_note,
      'alasan_koreksi', v_alasan,
      'added_by', v_user.full_name,
      'added_at', v_now
    )
  );

  RETURN jsonb_build_object(
    'conflict', false,
    'detail_id', v_new_detail_id,
    'log_id', v_log_id,
    'item_id', v_item.id,
    'log_date', p_log_date,
    'shift', p_shift,
    'value', v_next_val,
    'value_text', v_next_text,
    'is_off', v_is_off,
    'status_isian', v_db_status,
    'catatan', v_next_note
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_admin_add_monitoring_detail(date, integer, uuid, numeric, text, text, text, text, boolean) TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. RPC Atomik `rpc_admin_update_monitoring_item`
--    Mengedit Nama Titik, Grup/Area, Kategori, Satuan, Batas Min/Max/Margin,
--    Status Aktif (Admin & Super Admin), serta Kode Sistem (khusus Super Admin).
-- ----------------------------------------------------------------------------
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
  p_code text DEFAULT NULL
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
  v_next_code text;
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

  UPDATE public.monitoring_items
  SET
    code = v_next_code,
    name = v_clean_name,
    group_name = v_clean_group,
    category = v_clean_cat,
    unit = v_clean_unit,
    min_val = p_min_val,
    max_val = p_max_val,
    margin = COALESCE(p_margin, 0),
    is_active = COALESCE(p_is_active, true),
    updated_at = now()
  WHERE id = p_item_id;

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
      'Update Master Titik %s [%s] -> %s [%s] (%s · %s)',
      v_old.name,
      v_old.code,
      v_clean_name,
      v_next_code,
      v_clean_group,
      v_clean_cat
    ),
    jsonb_build_object(
      'code', v_old.code,
      'name', v_old.name,
      'group_name', v_old.group_name,
      'category', v_old.category,
      'unit', v_old.unit,
      'min_val', v_old.min_val,
      'max_val', v_old.max_val,
      'margin', v_old.margin,
      'is_active', v_old.is_active
    ),
    jsonb_build_object(
      'code', v_next_code,
      'name', v_clean_name,
      'group_name', v_clean_group,
      'category', v_clean_cat,
      'unit', v_clean_unit,
      'min_val', p_min_val,
      'max_val', p_max_val,
      'margin', COALESCE(p_margin, 0),
      'is_active', COALESCE(p_is_active, true),
      'updated_by', v_user.full_name
    )
  );

  RETURN jsonb_build_object(
    'id', p_item_id,
    'code', v_next_code,
    'name', v_clean_name,
    'group_name', v_clean_group,
    'category', v_clean_cat,
    'unit', v_clean_unit
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_admin_update_monitoring_item(uuid, text, text, text, text, numeric, numeric, numeric, boolean, text) TO authenticated;

COMMIT;
