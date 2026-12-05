-- ============================================================================
-- MTCCore LBI — Fitur Paste Laporan WA (Monitoring Suhu & Energi)
-- 1. Menjamin titik master 'ARISTON' tersedia secara idempoten.
-- 2. Menyediakan RPC atomik `rpc_upsert_monitoring_wa_import` khusus Admin &
--    Super Admin (SECURITY DEFINER + FOR UPDATE lock + audit_logs).
-- Idempoten & aman dijalankan berulang di Supabase SQL Editor.
-- ============================================================================

BEGIN;

-- 1. Pastikan master titik Ariston tersedia di public.monitoring_items
INSERT INTO public.monitoring_items (
  code,
  name,
  group_name,
  sub_group,
  category,
  unit,
  min_val,
  max_val,
  margin,
  sort_order,
  is_active,
  tipe_input,
  opsi,
  desimal,
  kumulatif,
  jenis_shift
)
SELECT
  'ARISTON',
  'Ariston',
  'Utility & pemanas',
  'Utility',
  'suhu',
  '°C',
  NULL,
  NULL,
  0,
  19,
  true,
  'angka',
  '',
  1,
  false,
  'sebagian'
WHERE NOT EXISTS (
  SELECT 1 FROM public.monitoring_items WHERE code = 'ARISTON'
)
ON CONFLICT DO NOTHING;

-- 2. RPC Atomik Import / UPSERT Laporan WhatsApp (Khusus Admin & Super Admin)
CREATE OR REPLACE FUNCTION public.rpc_upsert_monitoring_wa_import(
  p_batches jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user record;
  v_batch jsonb;
  v_log_date date;
  v_shift integer;
  v_batch_note text;
  v_batch_code text;
  v_log_id uuid;
  v_elem jsonb;
  v_item record;
  v_existing_detail_id uuid;
  v_val_num numeric;
  v_val_text text;
  v_is_off boolean;
  v_req_status text;
  v_req_out boolean;
  v_status text;
  v_is_out boolean;
  v_note text;
  v_batches_saved integer := 0;
  v_items_upserted integer := 0;
  v_bahaya_count integer := 0;
  v_waspada_count integer := 0;
  v_off_count integer := 0;
BEGIN
  -- Validasi RBAC ketat di sisi server (Teknisi & role lain ditolak mutlak)
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: fitur Paste Laporan WA hanya tersedia untuk Admin dan Super Admin.';
  END IF;

  IF p_batches IS NULL OR jsonb_typeof(p_batches) <> 'array' OR jsonb_array_length(p_batches) = 0 THEN
    RAISE EXCEPTION 'Payload batch laporan WA tidak boleh kosong.';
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

  FOR v_batch IN SELECT * FROM jsonb_array_elements(p_batches)
  LOOP
    v_log_date := NULLIF(trim(COALESCE(v_batch ->> 'log_date', '')), '')::date;
    v_shift := COALESCE((v_batch ->> 'shift')::integer, 0);
    v_batch_note := trim(COALESCE(v_batch ->> 'catatan', 'Import Laporan WA'));

    IF v_log_date IS NULL THEN
      RAISE EXCEPTION 'Tanggal monitoring pada salah satu batch tidak valid.';
    END IF;

    IF v_shift < 1 OR v_shift > 9 THEN
      RAISE EXCEPTION 'Nomor shift tidak valid: %', v_shift;
    END IF;

    IF v_batch -> 'items' IS NULL
      OR jsonb_typeof(v_batch -> 'items') <> 'array'
      OR jsonb_array_length(v_batch -> 'items') = 0 THEN
      CONTINUE;
    END IF;

    v_batch_code := 'BWA' || to_char(v_log_date, 'YYYYMMDD') || '-S' || v_shift::text || '-' ||
                    lpad((floor(random() * 900 + 100))::int::text, 3, '0');

    -- UPSERT Header Batch berdasarkan partial unique index (log_date, shift) WHERE mode = 'Normal'
    INSERT INTO public.monitoring_logs (
      log_date,
      shift,
      submitted_by,
      submitted_by_user_id,
      submitted_at,
      mode,
      batch_code,
      versi_jadwal,
      is_revisi,
      alasan_koreksi,
      catatan
    ) VALUES (
      v_log_date,
      v_shift,
      v_user.full_name,
      v_user.id,
      now(),
      'Normal',
      v_batch_code,
      1,
      false,
      '',
      v_batch_note
    )
    ON CONFLICT (log_date, shift) WHERE mode = 'Normal'
    DO UPDATE SET
      submitted_by         = EXCLUDED.submitted_by,
      submitted_by_user_id = EXCLUDED.submitted_by_user_id,
      submitted_at         = now(),
      batch_code           = EXCLUDED.batch_code,
      is_revisi            = true,
      alasan_koreksi       = 'Pembaruan melalui Paste Laporan WA',
      catatan              = COALESCE(NULLIF(EXCLUDED.catatan, ''), public.monitoring_logs.catatan)
    RETURNING id INTO v_log_id;

    -- Kunci baris detail eksisting untuk mencegah race condition impor paralel
    PERFORM 1
    FROM public.monitoring_log_details
    WHERE log_id = v_log_id
    FOR UPDATE;

    v_batches_saved := v_batches_saved + 1;

    FOR v_elem IN SELECT * FROM jsonb_array_elements(v_batch -> 'items')
    LOOP
      IF COALESCE(trim(v_elem ->> 'item_id'), '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        CONTINUE;
      END IF;

      SELECT *
      INTO v_item
      FROM public.monitoring_items
      WHERE id = trim(v_elem ->> 'item_id')::uuid;

      IF v_item.id IS NULL THEN
        CONTINUE;
      END IF;

      v_is_off := COALESCE((v_elem ->> 'is_off')::boolean, false);
      v_val_num := CASE
        WHEN v_elem ? 'value' AND jsonb_typeof(v_elem -> 'value') IN ('number', 'string')
             AND trim(COALESCE(v_elem ->> 'value', '')) ~ '^-?[0-9]+(\.[0-9]+)?$'
        THEN (v_elem ->> 'value')::numeric
        ELSE NULL
      END;
      v_val_text := NULLIF(trim(COALESCE(v_elem ->> 'value_text', '')), '');
      v_req_status := NULLIF(trim(COALESCE(v_elem ->> 'status_isian', '')), '');
      v_req_out := COALESCE((v_elem ->> 'is_out_of_range')::boolean, false);
      v_note := trim(COALESCE(v_elem ->> 'catatan', ''));

      -- Evaluasi status & out-of-range dengan pengaman CHECK constraint DB
      IF v_is_off THEN
        v_val_num := NULL;
        v_val_text := NULL;
        v_status := 'OFF';
        v_is_out := false;
      ELSIF v_req_status = 'Bahaya' AND v_val_num IS NULL THEN
        -- Kasus khusus seperti WM Rusak (nilai NULL, status Bahaya)
        v_status := 'Bahaya';
        v_is_out := true;
      ELSIF v_val_num IS NOT NULL AND v_item.min_val IS NOT NULL AND v_item.max_val IS NOT NULL THEN
        IF v_val_num < v_item.min_val OR v_val_num > v_item.max_val THEN
          v_status := 'Bahaya';
          v_is_out := true;
        ELSIF COALESCE(v_item.margin, 0) > 0
          AND (v_val_num < (v_item.min_val + v_item.margin) OR v_val_num > (v_item.max_val - v_item.margin)) THEN
          v_status := 'Waspada';
          v_is_out := false;
        ELSE
          v_status := 'Normal';
          v_is_out := false;
        END IF;
      ELSE
        v_status := CASE
          WHEN v_req_status IN ('Normal', 'Waspada', 'Bahaya', 'OFF') THEN v_req_status
          ELSE 'Normal'
        END;
        v_is_out := v_req_out OR (v_status = 'Bahaya');
      END IF;

      SELECT id
      INTO v_existing_detail_id
      FROM public.monitoring_log_details
      WHERE log_id = v_log_id
        AND item_id = v_item.id
      ORDER BY id DESC
      LIMIT 1;

      IF v_existing_detail_id IS NOT NULL THEN
        UPDATE public.monitoring_log_details
        SET
          value           = v_val_num,
          value_text      = v_val_text,
          is_off          = v_is_off,
          is_out_of_range = v_is_out,
          status_isian    = v_status,
          catatan         = v_note
        WHERE id = v_existing_detail_id;
      ELSE
        INSERT INTO public.monitoring_log_details (
          log_id,
          item_id,
          value,
          value_text,
          is_off,
          photo_url,
          photo_path,
          is_out_of_range,
          status_isian,
          catatan
        ) VALUES (
          v_log_id,
          v_item.id,
          v_val_num,
          v_val_text,
          v_is_off,
          NULL,
          NULL,
          v_is_out,
          v_status,
          v_note
        );
      END IF;

      v_items_upserted := v_items_upserted + 1;
      IF v_status = 'Bahaya' THEN
        v_bahaya_count := v_bahaya_count + 1;
      ELSIF v_status = 'Waspada' THEN
        v_waspada_count := v_waspada_count + 1;
      ELSIF v_status = 'OFF' THEN
        v_off_count := v_off_count + 1;
      END IF;
    END LOOP;
  END LOOP;

  INSERT INTO public.audit_logs (
    user_id,
    username,
    aksi,
    modul,
    table_name,
    record_id,
    detail,
    new_data
  ) VALUES (
    v_user.id,
    v_user.username,
    'WA_IMPORT',
    'monitoring_suhu',
    'monitoring_logs',
    '',
    format('Paste Laporan WA: %s batch, %s titik (Bahaya: %s, Waspada: %s, OFF: %s)', v_batches_saved, v_items_upserted, v_bahaya_count, v_waspada_count, v_off_count),
    jsonb_build_object(
      'batches_saved', v_batches_saved,
      'items_upserted', v_items_upserted,
      'bahaya_count', v_bahaya_count,
      'waspada_count', v_waspada_count,
      'off_count', v_off_count
    )
  );

  RETURN jsonb_build_object(
    'batches_saved', v_batches_saved,
    'items_upserted', v_items_upserted,
    'bahaya_count', v_bahaya_count,
    'waspada_count', v_waspada_count,
    'off_count', v_off_count
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_upsert_monitoring_wa_import(jsonb) TO authenticated;

-- 3. Perbarui view v_latest_monitoring_snapshot agar status OFF & catatan ikut tampil
CREATE OR REPLACE VIEW public.v_latest_monitoring_snapshot
WITH (security_invoker = true) AS
SELECT
  mi.id AS item_id,
  mi.code,
  mi.name,
  mi.group_name,
  mi.sub_group,
  mi.category,
  mi.tipe_input,
  mi.unit,
  mi.min_val,
  mi.max_val,
  mi.margin,
  mi.kumulatif,
  mi.jenis_shift,
  mi.sort_order,
  mld.value AS latest_value,
  mld.value_text AS latest_value_text,
  mld.status_isian AS latest_status,
  mld.photo_url AS latest_photo_url,
  mld.log_date AS latest_log_date,
  mld.shift AS latest_shift,
  mld.submitted_by AS latest_submitted_by,
  mld.submitted_at AS latest_submitted_at
FROM public.monitoring_items mi
LEFT JOIN LATERAL (
  SELECT d.value, d.value_text, d.status_isian, d.photo_url, l.log_date, l.shift, l.submitted_by, l.submitted_at
  FROM public.monitoring_log_details d
  JOIN public.monitoring_logs l ON l.id = d.log_id
  WHERE d.item_id = mi.id
    AND l.mode = 'Normal'
  ORDER BY l.log_date DESC, l.shift DESC, l.submitted_at DESC
  LIMIT 1
) mld ON true
WHERE mi.is_active = true
ORDER BY mi.sort_order ASC;

GRANT SELECT ON public.v_latest_monitoring_snapshot TO authenticated;

COMMIT;
