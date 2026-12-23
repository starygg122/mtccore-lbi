-- ============================================================================
-- MTCCore LBI — Allow Admin & Super Admin 5-Second Quick Undo on Soft Delete
-- Menjaga pemulihan arsip lama tetap eksklusif Super Admin, namun mengizinkan
-- Admin membatalkan (Undo) soft-delete yang baru saja dilakukan (grace window 30 detik).
-- ============================================================================

BEGIN;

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
      IF public.is_super_admin() THEN
        v_action := 'RESTORE';
      ELSIF public.is_admin_or_super() AND OLD.deleted_at >= (now() - interval '30 seconds') THEN
        v_action := 'UNDO_SOFT_DELETE';
      ELSE
        RAISE EXCEPTION 'Akses ditolak: hanya Super Admin yang dapat memulihkan data terhapus dari arsip.';
      END IF;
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
      WHEN v_action = 'UNDO_SOFT_DELETE' THEN format('Urungkan (Undo) soft delete %s (%s) oleh %s', v_modul, v_record_code, COALESCE(v_actor_name, v_actor_username))
      WHEN v_action = 'RESTORE' THEN format('Pulihkan %s (%s) oleh %s', v_modul, v_record_code, COALESCE(v_actor_name, v_actor_username))
      ELSE format('Perubahan status hapus %s (%s)', v_modul, v_record_code)
    END,
    jsonb_build_object('deleted_at', OLD.deleted_at, 'deleted_by', OLD.deleted_by),
    jsonb_build_object('deleted_at', NEW.deleted_at, 'deleted_by', NEW.deleted_by)
  );

  RETURN NEW;
END;
$$;

COMMIT;
