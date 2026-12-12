-- ============================================================================
-- MTCCore LBI — Fitur Hapus, Cek Relevansi Riwayat, Merge ke Titik Lain,
-- & Soft-Delete (Arsip) pada Master Titik Monitoring (`monitoring_items`)
-- Idempoten & aman dijalankan berulang.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Tambah kolom `is_deleted` pada `public.monitoring_items`
-- ----------------------------------------------------------------------------
ALTER TABLE public.monitoring_items
  ADD COLUMN IF NOT EXISTS is_deleted boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_monitoring_items_active_not_deleted
  ON public.monitoring_items (is_deleted, is_active, sort_order);

-- ----------------------------------------------------------------------------
-- 2. Perbarui view `v_latest_monitoring_snapshot` agar mengecualikan item arsip
-- ----------------------------------------------------------------------------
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
  mld.submitted_at AS latest_submitted_at,
  mi.ct_factor,
  mld.source_type AS latest_source_type
FROM public.monitoring_items mi
LEFT JOIN LATERAL (
  SELECT d.value, d.value_text, d.status_isian, d.photo_url, l.log_date, l.shift, l.submitted_by, l.submitted_at, l.source_type
  FROM public.monitoring_log_details d
  JOIN public.monitoring_logs l ON l.id = d.log_id
  WHERE d.item_id = mi.id
    AND l.mode = 'Normal'
  ORDER BY l.log_date DESC, l.shift DESC, l.submitted_at DESC
  LIMIT 1
) mld ON true
WHERE mi.is_active = true
  AND COALESCE(mi.is_deleted, false) = false
ORDER BY mi.sort_order ASC;

GRANT SELECT ON public.v_latest_monitoring_snapshot TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. Helper Internal: Re-index `sort_order` (1, 2, 3, ...) untuk item non-arsip
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_resequence_monitoring_items()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  WITH ranked AS (
    SELECT
      id,
      ROW_NUMBER() OVER (ORDER BY sort_order ASC, created_at ASC, id ASC) AS next_order
    FROM public.monitoring_items
    WHERE COALESCE(is_deleted, false) = false
  )
  UPDATE public.monitoring_items mi
  SET sort_order = ranked.next_order
  FROM ranked
  WHERE mi.id = ranked.id
    AND mi.sort_order IS DISTINCT FROM ranked.next_order;
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. RPC Cek Relevansi Riwayat Data Titik Monitoring (Admin & Super Admin)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_check_monitoring_item_history(
  p_item_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item record;
  v_count integer := 0;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin dan Admin yang dapat memeriksa riwayat titik monitoring.';
  END IF;

  SELECT id, code, name, group_name, area_zone, is_deleted
  INTO v_item
  FROM public.monitoring_items
  WHERE id = p_item_id;

  IF v_item.id IS NULL THEN
    RAISE EXCEPTION 'Titik ukur tidak ditemukan.';
  END IF;

  SELECT count(*)::integer
  INTO v_count
  FROM public.monitoring_log_details
  WHERE item_id = p_item_id;

  RETURN jsonb_build_object(
    'item_id', v_item.id,
    'code', v_item.code,
    'name', v_item.name,
    'group_name', v_item.group_name,
    'area_zone', v_item.area_zone,
    'history_count', v_count
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_check_monitoring_item_history(uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. RPC Hapus Permanen (jika 0 riwayat) atau Arsip / Soft-Delete (jika ada riwayat)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_delete_monitoring_item(
  p_item_id uuid,
  p_mode text DEFAULT 'auto'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user record;
  v_item record;
  v_count integer := 0;
  v_action text;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin dan Admin yang dapat menghapus titik monitoring.';
  END IF;

  SELECT id, username, full_name
  INTO v_user
  FROM public.users
  WHERE auth_user_id = auth.uid()
    AND is_active = true
  LIMIT 1;

  IF v_user.id IS NULL THEN
    RAISE EXCEPTION 'Profil pengguna aktif tidak ditemukan.';
  END IF;

  SELECT *
  INTO v_item
  FROM public.monitoring_items
  WHERE id = p_item_id
  FOR UPDATE;

  IF v_item.id IS NULL THEN
    RAISE EXCEPTION 'Titik ukur tidak ditemukan.';
  END IF;

  SELECT count(*)::integer
  INTO v_count
  FROM public.monitoring_log_details
  WHERE item_id = p_item_id;

  IF p_mode = 'hard_delete' AND v_count > 0 THEN
    RAISE EXCEPTION 'Titik "%" memiliki % riwayat monitoring sehingga tidak bisa hard-delete langsung. Gunakan Merge atau Arsip.', v_item.name, v_count;
  END IF;

  IF v_count = 0 AND p_mode IN ('auto', 'hard_delete') THEN
    DELETE FROM public.monitoring_items WHERE id = p_item_id;
    v_action := 'hard_delete';
  ELSE
    UPDATE public.monitoring_items
    SET is_deleted = true,
        is_active = false,
        updated_at = now()
    WHERE id = p_item_id;
    v_action := 'archive';
  END IF;

  PERFORM public.fn_resequence_monitoring_items();

  INSERT INTO public.audit_logs (
    user_id, username, aksi, modul, table_name, record_id, detail, old_data, new_data
  ) VALUES (
    v_user.id,
    v_user.username,
    CASE WHEN v_action = 'hard_delete' THEN 'HARD_DELETE_MONITORING_ITEM' ELSE 'ARCHIVE_MONITORING_ITEM' END,
    'monitoring_suhu',
    'monitoring_items',
    p_item_id::text,
    format(
      '%s titik monitoring %s [%s] (riwayat: %s)',
      CASE WHEN v_action = 'hard_delete' THEN 'Hapus permanen' ELSE 'Arsipkan (soft-delete)' END,
      v_item.name,
      v_item.code,
      v_count
    ),
    to_jsonb(v_item),
    jsonb_build_object('action', v_action, 'history_count', v_count, 'deleted_by', v_user.full_name)
  );

  RETURN jsonb_build_object(
    'action', v_action,
    'item_id', p_item_id,
    'item_name', v_item.name,
    'item_code', v_item.code,
    'history_count', v_count
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_delete_monitoring_item(uuid, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. RPC Gabungkan Riwayat ke Titik Lain (Merge) lalu Hapus Titik Lama
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_merge_and_delete_monitoring_item(
  p_source_item_id uuid,
  p_target_item_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user record;
  v_source record;
  v_target record;
  v_moved_count integer := 0;
  v_skipped_dup_count integer := 0;
  v_total_source integer := 0;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin dan Admin yang dapat menggabungkan riwayat titik monitoring.';
  END IF;

  IF p_source_item_id IS NULL OR p_target_item_id IS NULL THEN
    RAISE EXCEPTION 'Titik asal dan titik tujuan wajib dipilih.';
  END IF;

  IF p_source_item_id = p_target_item_id THEN
    RAISE EXCEPTION 'Titik tujuan penggabungan tidak boleh sama dengan titik yang dihapus.';
  END IF;

  SELECT id, username, full_name
  INTO v_user
  FROM public.users
  WHERE auth_user_id = auth.uid()
    AND is_active = true
  LIMIT 1;

  IF v_user.id IS NULL THEN
    RAISE EXCEPTION 'Profil pengguna aktif tidak ditemukan.';
  END IF;

  -- Lock kedua item dalam urutan UUID deterministik untuk mencegah deadlock
  IF p_source_item_id < p_target_item_id THEN
    SELECT * INTO v_source FROM public.monitoring_items WHERE id = p_source_item_id FOR UPDATE;
    SELECT * INTO v_target FROM public.monitoring_items WHERE id = p_target_item_id FOR UPDATE;
  ELSE
    SELECT * INTO v_target FROM public.monitoring_items WHERE id = p_target_item_id FOR UPDATE;
    SELECT * INTO v_source FROM public.monitoring_items WHERE id = p_source_item_id FOR UPDATE;
  END IF;

  IF v_source.id IS NULL THEN
    RAISE EXCEPTION 'Titik ukur asal tidak ditemukan.';
  END IF;
  IF v_target.id IS NULL OR COALESCE(v_target.is_deleted, false) = true THEN
    RAISE EXCEPTION 'Titik ukur tujuan tidak ditemukan atau sudah diarsipkan.';
  END IF;

  SELECT count(*)::integer
  INTO v_total_source
  FROM public.monitoring_log_details
  WHERE item_id = p_source_item_id;

  -- Jika pada log_id (Shift & Tanggal) yang sama titik tujuan SUDAH terisi, pertahankan data tujuan & hapus duplikat asal
  DELETE FROM public.monitoring_log_details d_src
  WHERE d_src.item_id = p_source_item_id
    AND EXISTS (
      SELECT 1
      FROM public.monitoring_log_details d_dst
      WHERE d_dst.log_id = d_src.log_id
        AND d_dst.item_id = p_target_item_id
    );
  GET DIAGNOSTICS v_skipped_dup_count = ROW_COUNT;

  -- Pindahkan seluruh sisa riwayat & foto titik asal ke titik tujuan
  UPDATE public.monitoring_log_details
  SET item_id = p_target_item_id
  WHERE item_id = p_source_item_id;
  GET DIAGNOSTICS v_moved_count = ROW_COUNT;

  -- Hapus titik asal dari master setting
  DELETE FROM public.monitoring_items WHERE id = p_source_item_id;

  -- Susun ulang sort_order item yang tersisa (1, 2, 3, ...)
  PERFORM public.fn_resequence_monitoring_items();

  INSERT INTO public.audit_logs (
    user_id, username, aksi, modul, table_name, record_id, detail, old_data, new_data
  ) VALUES (
    v_user.id,
    v_user.username,
    'MERGE_DELETE_MONITORING_ITEM',
    'monitoring_suhu',
    'monitoring_items',
    p_source_item_id::text,
    format(
      'Merge & Hapus %s [%s] -> %s [%s] (dipindah: %s, dilewati karena tujuan sudah terisi: %s)',
      v_source.name,
      v_source.code,
      v_target.name,
      v_target.code,
      v_moved_count,
      v_skipped_dup_count
    ),
    to_jsonb(v_source),
    jsonb_build_object(
      'target_item_id', v_target.id,
      'target_code', v_target.code,
      'target_name', v_target.name,
      'total_source_history', v_total_source,
      'moved_count', v_moved_count,
      'skipped_duplicate_count', v_skipped_dup_count,
      'merged_by', v_user.full_name
    )
  );

  RETURN jsonb_build_object(
    'action', 'merge_and_delete',
    'source_id', p_source_item_id,
    'source_name', v_source.name,
    'target_id', v_target.id,
    'target_name', v_target.name,
    'total_source_history', v_total_source,
    'moved_count', v_moved_count,
    'skipped_duplicate_count', v_skipped_dup_count
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_merge_and_delete_monitoring_item(uuid, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
