-- ============================================================================
-- MTCCore LBI — Admin/Super Admin Edit & Delete History PM + Audit Trail + Strict RLS
-- Idempoten & aman dijalankan berulang di Supabase.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Tambah kolom jejak audit edit pada `public.pm_histories`
-- ----------------------------------------------------------------------------
ALTER TABLE public.pm_histories
  ADD COLUMN IF NOT EXISTS edited_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS edited_by_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS edited_at timestamptz,
  ADD COLUMN IF NOT EXISTS edit_reason text NOT NULL DEFAULT '';

-- ----------------------------------------------------------------------------
-- 2. Perketat RLS `public.pm_histories`:
--    - Teknisi / role operasional non-admin HANYA boleh UPDATE / DELETE baris DRAFT.
--    - Baris SUBMITTED hanya boleh diedit atau dihapus oleh Super Admin & Admin.
-- ----------------------------------------------------------------------------
ALTER TABLE public.pm_histories ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pm_histories_update_ops ON public.pm_histories;
DROP POLICY IF EXISTS pm_histories_update_admin_or_draft ON public.pm_histories;
CREATE POLICY pm_histories_update_admin_or_draft
  ON public.pm_histories
  FOR UPDATE
  TO authenticated
  USING (
    public.is_admin_or_super()
    OR (public.is_operational_role() AND status = 'DRAFT')
  )
  WITH CHECK (
    public.is_admin_or_super()
    OR (public.is_operational_role() AND status = 'DRAFT')
  );

DROP POLICY IF EXISTS pm_histories_delete_admin ON public.pm_histories;
DROP POLICY IF EXISTS pm_histories_delete_admin_or_draft ON public.pm_histories;
CREATE POLICY pm_histories_delete_admin_or_draft
  ON public.pm_histories
  FOR DELETE
  TO authenticated
  USING (
    public.is_admin_or_super()
    OR (public.is_operational_role() AND status = 'DRAFT')
  );

-- ----------------------------------------------------------------------------
-- 3. Helper internal ekstraksi path storage `cmms-attachments` dari path / URL
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_extract_pm_storage_path(
  p_path text,
  p_url text
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_clean_path text := btrim(COALESCE(p_path, ''));
  v_clean_url text := btrim(COALESCE(p_url, ''));
  v_marker text := '/storage/v1/object/public/cmms-attachments/';
  v_pos integer;
  v_extracted text;
BEGIN
  IF v_clean_path <> '' THEN
    RETURN v_clean_path;
  END IF;

  IF v_clean_url <> '' THEN
    v_pos := position(v_marker IN v_clean_url);
    IF v_pos > 0 THEN
      v_extracted := substring(v_clean_url FROM v_pos + char_length(v_marker));
      v_extracted := split_part(v_extracted, '?', 1);
      RETURN btrim(v_extracted);
    END IF;
  END IF;

  RETURN '';
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. RPC Atomik: Edit History PM (Khusus Super Admin & Admin)
--    - Mengizinkan ubah tanggal, jam, shift, frekuensi, teknisi/PIC, mode cepat/detail,
--      nilai/status tiap item checklist, catatan temuan, foto bukti, & catatan umum.
--    - Mencatat audit `edited_by`, `edited_by_name`, `edited_at`, & `edit_reason`.
--    - Mengembalikan `removed_photo_paths` agar foto lama yang diganti/dihapus
--      dapat dibersihkan rapi dari Supabase Storage.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_admin_update_pm_history(
  p_history_id uuid,
  p_tanggal date,
  p_jam_pelaksanaan text DEFAULT '',
  p_shift integer DEFAULT 1,
  p_pelaksana_names text[] DEFAULT NULL,
  p_frekuensi text DEFAULT NULL,
  p_is_quick_mode boolean DEFAULT false,
  p_detail_cek jsonb DEFAULT '[]'::jsonb,
  p_catatan text DEFAULT '',
  p_edit_reason text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user record;
  v_existing public.pm_histories%ROWTYPE;
  v_updated public.pm_histories%ROWTYPE;
  v_clean_jam text := btrim(COALESCE(p_jam_pelaksanaan, ''));
  v_pelaksana_clean text[] := ARRAY[]::text[];
  v_raw_name text;
  v_norm_freq text;
  v_old_paths text[] := ARRAY[]::text[];
  v_new_paths text[] := ARRAY[]::text[];
  v_removed_paths text[] := ARRAY[]::text[];
  v_tmp_path text;
  v_elem jsonb;
  v_idx integer := 0;
  v_item_name text;
  v_tipe text;
  v_status text;
  v_nilai text;
  v_ada_temuan boolean;
  v_ket_temuan text;
  v_foto_url text;
  v_foto_path text;
  v_first_foto_url text := '';
  v_first_foto_path text := '';
  v_normalized_items jsonb := '[]'::jsonb;
  v_has_ng boolean := false;
  v_has_temuan boolean := false;
  v_hasil text := 'Normal';
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin dan Admin yang dapat mengedit History PM.';
  END IF;

  IF p_history_id IS NULL THEN
    RAISE EXCEPTION 'ID History PM tidak valid.';
  END IF;

  IF p_tanggal IS NULL THEN
    RAISE EXCEPTION 'Tanggal pelaksanaan PM wajib diisi.';
  END IF;

  IF p_shift IS NULL OR p_shift NOT IN (1, 2, 3) THEN
    RAISE EXCEPTION 'Shift pelaksanaan PM harus 1, 2, atau 3.';
  END IF;

  IF v_clean_jam <> '' AND v_clean_jam !~ '^([01]\d|2[0-3]):[0-5]\d$' THEN
    RAISE EXCEPTION 'Format Jam PM tidak valid (%). Gunakan format HH:MM.', v_clean_jam;
  END IF;

  SELECT id, full_name, username, role
  INTO v_user
  FROM public.users
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  IF v_user.id IS NULL THEN
    RAISE EXCEPTION 'Akun pengguna tidak terverifikasi atau nonaktif.';
  END IF;

  SELECT *
  INTO v_existing
  FROM public.pm_histories
  WHERE id = p_history_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data History PM tidak ditemukan atau sudah dihapus.';
  END IF;

  -- Normalisasi & deduplikasi daftar teknisi/PIC
  IF p_pelaksana_names IS NOT NULL AND array_length(p_pelaksana_names, 1) > 0 THEN
    FOREACH v_raw_name IN ARRAY p_pelaksana_names LOOP
      v_raw_name := btrim(COALESCE(v_raw_name, ''));
      IF v_raw_name <> '' AND NOT EXISTS (
        SELECT 1 FROM unnest(v_pelaksana_clean) AS x WHERE lower(x) = lower(v_raw_name)
      ) THEN
        v_pelaksana_clean := array_append(v_pelaksana_clean, v_raw_name);
      END IF;
    END LOOP;
  END IF;

  IF array_length(v_pelaksana_clean, 1) IS NULL THEN
    RAISE EXCEPTION 'Minimal 1 Nama Teknisi / PIC wajib dipilih.';
  END IF;

  v_norm_freq := CASE
    WHEN NULLIF(btrim(COALESCE(p_frekuensi, '')), '') IS NOT NULL
      THEN public.fn_normalize_pm_frequency(p_frekuensi, '')
    ELSE v_existing.frekuensi
  END;

  -- Kumpulkan daftar path foto lama untuk deteksi orphan cleanup
  v_tmp_path := public.fn_extract_pm_storage_path(v_existing.foto_path, v_existing.foto_url);
  IF v_tmp_path <> '' THEN
    v_old_paths := array_append(v_old_paths, v_tmp_path);
  END IF;

  IF v_existing.detail_cek IS NOT NULL AND jsonb_typeof(v_existing.detail_cek) = 'array' THEN
    FOR v_elem IN SELECT * FROM jsonb_array_elements(v_existing.detail_cek) LOOP
      v_tmp_path := public.fn_extract_pm_storage_path(v_elem->>'foto_path', v_elem->>'foto_url');
      IF v_tmp_path <> '' THEN
        v_old_paths := array_append(v_old_paths, v_tmp_path);
      END IF;
    END LOOP;
  END IF;

  -- Mode Cepat vs Detail Checklist
  IF COALESCE(p_is_quick_mode, false) = true THEN
    v_normalized_items := '[]'::jsonb;
    v_hasil := 'Normal';
    v_first_foto_path := '';
    v_first_foto_url := '';
  ELSE
    IF p_detail_cek IS NULL OR jsonb_typeof(p_detail_cek) <> 'array' OR jsonb_array_length(p_detail_cek) = 0 THEN
      RAISE EXCEPTION 'Mode Detail Checklist wajib memiliki minimal 1 item checklist.';
    END IF;

    FOR v_elem IN SELECT * FROM jsonb_array_elements(p_detail_cek) LOOP
      v_idx := v_idx + 1;
      v_item_name := COALESCE(NULLIF(btrim(COALESCE(v_elem->>'pertanyaan', '')), ''), 'Item #' || v_idx::text);
      v_tipe := lower(btrim(COALESCE(v_elem->>'tipe', 'ok_ng')));
      IF v_tipe NOT IN ('ok_ng', 'ok_ng_nilai', 'angka', 'teks') THEN
        v_tipe := 'ok_ng';
      END IF;
      v_status := upper(btrim(COALESCE(v_elem->>'status', '')));
      v_nilai := btrim(COALESCE(v_elem->>'nilai', ''));
      v_ada_temuan := lower(btrim(COALESCE(v_elem->>'ada_temuan', 'false'))) IN ('true', 't', '1', 'yes');
      v_ket_temuan := btrim(COALESCE(v_elem->>'catatan', ''));
      v_foto_url := btrim(COALESCE(v_elem->>'foto_url', ''));
      v_foto_path := public.fn_extract_pm_storage_path(v_elem->>'foto_path', v_foto_url);

      IF v_tipe = 'ok_ng' THEN
        IF v_status NOT IN ('OK', 'NG') THEN
          RAISE EXCEPTION 'Item #% (%) belum dipilih status Aktual (OK / NG).', v_idx, v_item_name;
        END IF;
      ELSIF v_tipe = 'ok_ng_nilai' THEN
        IF v_status NOT IN ('OK', 'NG') OR v_nilai = '' THEN
          RAISE EXCEPTION 'Item #% (%) wajib dipilih OK/NG dan diisi Nilai Ukur Aktual.', v_idx, v_item_name;
        END IF;
      ELSE
        IF v_nilai = '' THEN
          RAISE EXCEPTION 'Item #% (%) belum diisi nilai Aktual.', v_idx, v_item_name;
        END IF;
      END IF;

      IF v_ada_temuan THEN
        IF v_ket_temuan = '' OR v_ket_temuan = '-' THEN
          RAISE EXCEPTION 'Item #% (%) mencentang "Ada Temuan" namun Keterangan Temuan belum diisi.', v_idx, v_item_name;
        END IF;
      ELSE
        v_ket_temuan := '-';
      END IF;

      IF v_foto_path <> '' THEN
        v_new_paths := array_append(v_new_paths, v_foto_path);
      END IF;

      IF v_first_foto_url = '' AND v_foto_url <> '' THEN
        v_first_foto_url := v_foto_url;
        v_first_foto_path := v_foto_path;
      END IF;

      IF v_status = 'NG' THEN
        v_has_ng := true;
      END IF;

      IF v_ada_temuan OR v_status = 'NG' THEN
        v_has_temuan := true;
      END IF;

      v_normalized_items := v_normalized_items || jsonb_build_array(
        v_elem || jsonb_build_object(
          'urutan', v_idx,
          'pertanyaan', v_item_name,
          'tipe', v_tipe,
          'status', v_status,
          'nilai', v_nilai,
          'ada_temuan', v_ada_temuan,
          'catatan', v_ket_temuan,
          'foto_path', v_foto_path,
          'foto_url', v_foto_url
        )
      );
    END LOOP;

    IF v_has_ng THEN
      v_hasil := 'Ada Temuan NG';
    ELSIF v_has_temuan THEN
      v_hasil := 'Perlu Tindak Lanjut';
    ELSE
      v_hasil := 'Normal';
    END IF;
  END IF;

  SELECT COALESCE(array_agg(DISTINCT old_p), '{}'::text[])
  INTO v_removed_paths
  FROM unnest(v_old_paths) AS old_p
  WHERE old_p <> ''
    AND NOT (old_p = ANY(v_new_paths));

  UPDATE public.pm_histories
  SET
    tanggal = p_tanggal,
    operational_date = p_tanggal,
    masuk_periode = to_char(p_tanggal, 'YYYY-MM'),
    jam_pelaksanaan = v_clean_jam,
    shift = p_shift,
    shift_code = 'SHIFT_' || p_shift::text,
    frekuensi = v_norm_freq,
    pelaksana_names = v_pelaksana_clean,
    teknisi_1 = COALESCE(v_pelaksana_clean[1], ''),
    teknisi_2 = COALESCE(v_pelaksana_clean[2], ''),
    teknisi_3 = COALESCE(v_pelaksana_clean[3], ''),
    catatan = btrim(COALESCE(p_catatan, '')),
    hasil = v_hasil,
    detail_cek = v_normalized_items,
    foto_path = v_first_foto_path,
    foto_url = v_first_foto_url,
    is_quick_mode = COALESCE(p_is_quick_mode, false),
    status = 'SUBMITTED',
    edited_by = v_user.id,
    edited_by_name = COALESCE(NULLIF(btrim(v_user.full_name), ''), v_user.username, 'Admin'),
    edited_at = now(),
    edit_reason = btrim(COALESCE(p_edit_reason, '')),
    updated_at = now()
  WHERE id = p_history_id
  RETURNING * INTO v_updated;

  RETURN jsonb_build_object(
    'record', to_jsonb(v_updated),
    'removed_photo_paths', to_jsonb(v_removed_paths)
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. RPC Atomik: Hapus History PM (Khusus Super Admin & Admin)
--    - Memastikan hak akses Super Admin / Admin di server.
--    - Mengembalikan seluruh path foto terkait agar dapat dibersihkan dari Storage.
--    - Trigger audit `trg_audit_pm_histories` otomatis mencatat data terhapus ke `audit_logs`.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_admin_delete_pm_history(
  p_history_id uuid,
  p_reason text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing public.pm_histories%ROWTYPE;
  v_photo_paths text[] := ARRAY[]::text[];
  v_tmp_path text;
  v_elem jsonb;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin dan Admin yang dapat menghapus History PM.';
  END IF;

  IF p_history_id IS NULL THEN
    RAISE EXCEPTION 'ID History PM tidak valid.';
  END IF;

  SELECT *
  INTO v_existing
  FROM public.pm_histories
  WHERE id = p_history_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data History PM tidak ditemukan atau sudah dihapus.';
  END IF;

  v_tmp_path := public.fn_extract_pm_storage_path(v_existing.foto_path, v_existing.foto_url);
  IF v_tmp_path <> '' THEN
    v_photo_paths := array_append(v_photo_paths, v_tmp_path);
  END IF;

  IF v_existing.detail_cek IS NOT NULL AND jsonb_typeof(v_existing.detail_cek) = 'array' THEN
    FOR v_elem IN SELECT * FROM jsonb_array_elements(v_existing.detail_cek) LOOP
      v_tmp_path := public.fn_extract_pm_storage_path(v_elem->>'foto_path', v_elem->>'foto_url');
      IF v_tmp_path <> '' THEN
        v_photo_paths := array_append(v_photo_paths, v_tmp_path);
      END IF;
    END LOOP;
  END IF;

  SELECT COALESCE(array_agg(DISTINCT p), '{}'::text[])
  INTO v_photo_paths
  FROM unnest(v_photo_paths) AS p
  WHERE p <> '';

  DELETE FROM public.pm_histories
  WHERE id = p_history_id;

  RETURN jsonb_build_object(
    'deleted_id', v_existing.id,
    'history_code', v_existing.history_code,
    'mesin', v_existing.mesin,
    'lokasi', v_existing.lokasi,
    'tanggal', v_existing.tanggal,
    'reason', btrim(COALESCE(p_reason, '')),
    'photo_paths', to_jsonb(v_photo_paths)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_extract_pm_storage_path(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_extract_pm_storage_path(text, text) TO authenticated;

REVOKE ALL ON FUNCTION public.rpc_admin_update_pm_history(uuid, date, text, integer, text[], text, boolean, jsonb, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_admin_update_pm_history(uuid, date, text, integer, text[], text, boolean, jsonb, text, text) TO authenticated;

REVOKE ALL ON FUNCTION public.rpc_admin_delete_pm_history(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_admin_delete_pm_history(uuid, text) TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';
