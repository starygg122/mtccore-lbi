-- ============================================================================
-- MTCCore LBI — Pengaturan Eskalasi WhatsApp Dinamis (`monitoring_wa_settings`)
-- & Tambah Titik Monitoring Dinamis (`rpc_admin_create_monitoring_item`)
-- Idempoten & aman dijalankan berulang.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Tabel public.monitoring_wa_settings (Pengaturan Eskalasi WA Dinamis)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.monitoring_wa_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  setting_key text NOT NULL UNIQUE DEFAULT 'default',
  escalation_message text NOT NULL DEFAULT 'Mohon tindak lanjut:',
  escalation_contacts jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_by_name text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Seed konfigurasi awal (idempoten)
INSERT INTO public.monitoring_wa_settings (
  setting_key,
  escalation_message,
  escalation_contacts,
  updated_by_name
) VALUES (
  'default',
  'Mohon tindak lanjut:',
  '[
    {"id":"wa-pic-1","nama":"PIC Eskalasi 1","no_wa":"6285771069539","is_active":true},
    {"id":"wa-pic-2","nama":"PIC Eskalasi 2","no_wa":"6281388216361","is_active":true},
    {"id":"wa-pic-3","nama":"PIC Eskalasi 3","no_wa":"6281225373038","is_active":true}
  ]'::jsonb,
  'System Seed'
)
ON CONFLICT (setting_key) DO NOTHING;

ALTER TABLE public.monitoring_wa_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "monitoring_wa_settings_select_auth" ON public.monitoring_wa_settings;
CREATE POLICY "monitoring_wa_settings_select_auth"
  ON public.monitoring_wa_settings FOR SELECT TO authenticated
  USING (public.is_authenticated_active());

DROP POLICY IF EXISTS "monitoring_wa_settings_write_admin" ON public.monitoring_wa_settings;
CREATE POLICY "monitoring_wa_settings_write_admin"
  ON public.monitoring_wa_settings FOR ALL TO authenticated
  USING (public.is_admin_or_super())
  WITH CHECK (public.is_admin_or_super());

-- ----------------------------------------------------------------------------
-- 2. RPC Atomik Simpan Pengaturan Notifikasi WA (Super Admin & Admin)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_save_monitoring_wa_settings(
  p_escalation_message text,
  p_escalation_contacts jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user record;
  v_msg text;
  v_elem jsonb;
  v_clean_contacts jsonb := '[]'::jsonb;
  v_raw_phone text;
  v_digits text;
  v_norm_phone text;
  v_name text;
  v_id text;
  v_active boolean;
  v_seen_phones text[] := ARRAY[]::text[];
  v_old_data jsonb;
  v_new_data jsonb;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin dan Admin yang dapat mengubah Pengaturan Notifikasi WA.';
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

  v_msg := COALESCE(NULLIF(trim(p_escalation_message), ''), 'Mohon tindak lanjut:');

  IF p_escalation_contacts IS NOT NULL AND jsonb_typeof(p_escalation_contacts) = 'array' THEN
    FOR v_elem IN SELECT * FROM jsonb_array_elements(p_escalation_contacts)
    LOOP
      v_raw_phone := COALESCE(v_elem ->> 'no_wa', '');
      v_digits := regexp_replace(v_raw_phone, '[^0-9]', '', 'g');

      IF v_digits = '' THEN
        CONTINUE;
      END IF;

      IF left(v_digits, 1) = '0' THEN
        v_norm_phone := '62' || substr(v_digits, 2);
      ELSIF left(v_digits, 2) = '62' THEN
        v_norm_phone := v_digits;
      ELSIF left(v_digits, 1) = '8' THEN
        v_norm_phone := '62' || v_digits;
      ELSE
        v_norm_phone := v_digits;
      END IF;

      IF length(v_norm_phone) < 9 OR length(v_norm_phone) > 16 THEN
        RAISE EXCEPTION 'Nomor WhatsApp tidak valid: % (harus format 628xxx, min 9 digit).', v_raw_phone;
      END IF;

      IF v_norm_phone = ANY(v_seen_phones) THEN
        CONTINUE;
      END IF;
      v_seen_phones := array_append(v_seen_phones, v_norm_phone);

      v_name := COALESCE(NULLIF(trim(v_elem ->> 'nama'), ''), 'PIC ' || v_norm_phone);
      v_id := COALESCE(NULLIF(trim(v_elem ->> 'id'), ''), gen_random_uuid()::text);
      v_active := COALESCE((v_elem ->> 'is_active')::boolean, true);

      v_clean_contacts := v_clean_contacts || jsonb_build_array(
        jsonb_build_object(
          'id', v_id,
          'nama', v_name,
          'no_wa', v_norm_phone,
          'is_active', v_active
        )
      );
    END LOOP;
  END IF;

  SELECT jsonb_build_object(
    'escalation_message', escalation_message,
    'escalation_contacts', escalation_contacts
  )
  INTO v_old_data
  FROM public.monitoring_wa_settings
  WHERE setting_key = 'default';

  INSERT INTO public.monitoring_wa_settings (
    setting_key,
    escalation_message,
    escalation_contacts,
    updated_by,
    updated_by_name,
    updated_at
  ) VALUES (
    'default',
    v_msg,
    v_clean_contacts,
    v_user.id,
    v_user.full_name,
    now()
  )
  ON CONFLICT (setting_key) DO UPDATE
  SET escalation_message = EXCLUDED.escalation_message,
      escalation_contacts = EXCLUDED.escalation_contacts,
      updated_by = EXCLUDED.updated_by,
      updated_by_name = EXCLUDED.updated_by_name,
      updated_at = EXCLUDED.updated_at;

  v_new_data := jsonb_build_object(
    'escalation_message', v_msg,
    'escalation_contacts', v_clean_contacts
  );

  INSERT INTO public.audit_logs (
    user_id, username, aksi, modul, table_name, record_id, detail, old_data, new_data
  ) VALUES (
    v_user.id,
    v_user.username,
    'UPDATE_MONITORING_WA_SETTINGS',
    'monitoring_suhu',
    'monitoring_wa_settings',
    'default',
    format('Update Pengaturan Eskalasi WA (%s kontak)', jsonb_array_length(v_clean_contacts)),
    v_old_data,
    v_new_data
  );

  RETURN jsonb_build_object(
    'setting_key', 'default',
    'escalation_message', v_msg,
    'escalation_contacts', v_clean_contacts,
    'updated_by_name', v_user.full_name,
    'updated_at', now()
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_save_monitoring_wa_settings(text, jsonb) TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. RPC Atomik Tambah Titik Monitoring Baru (Super Admin & Admin)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_admin_create_monitoring_item(
  p_code text,
  p_name text,
  p_group_name text,
  p_category text DEFAULT 'suhu',
  p_unit text DEFAULT '°C',
  p_min_val numeric DEFAULT NULL,
  p_max_val numeric DEFAULT NULL,
  p_margin numeric DEFAULT 0,
  p_tipe_input text DEFAULT 'angka',
  p_opsi text DEFAULT '',
  p_desimal integer DEFAULT 1,
  p_kumulatif boolean DEFAULT false,
  p_jenis_shift text DEFAULT 'sebagian',
  p_is_active boolean DEFAULT true
)
RETURNS public.monitoring_items
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user record;
  v_code text;
  v_name text;
  v_group text;
  v_cat text;
  v_tipe text;
  v_jenis text;
  v_sub text;
  v_next_order integer;
  v_inserted public.monitoring_items;
BEGIN
  IF NOT public.is_admin_or_super() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Super Admin dan Admin yang dapat menambah Master Titik Monitoring.';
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

  v_name := trim(COALESCE(p_name, ''));
  v_group := trim(COALESCE(p_group_name, ''));
  v_code := upper(regexp_replace(trim(COALESCE(p_code, '')), '[^A-Za-z0-9_-]', '_', 'g'));

  IF length(v_name) < 2 THEN
    RAISE EXCEPTION 'Nama Titik / Mesin wajib diisi minimal 2 karakter.';
  END IF;
  IF length(v_group) < 2 THEN
    RAISE EXCEPTION 'Kategori / Grup Area wajib diisi minimal 2 karakter.';
  END IF;
  IF length(v_code) < 2 THEN
    RAISE EXCEPTION 'Kode Sistem / ID Titik wajib diisi minimal 2 karakter.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.monitoring_items WHERE upper(code) = v_code) THEN
    RAISE EXCEPTION 'Kode Sistem "%" sudah digunakan titik lain.', v_code;
  END IF;

  v_cat := CASE WHEN lower(trim(COALESCE(p_category, 'suhu'))) = 'energi' THEN 'energi' ELSE 'suhu' END;
  v_tipe := CASE
    WHEN lower(trim(COALESCE(p_tipe_input, 'angka'))) IN ('angka', 'dropdown', 'pilihan')
      THEN lower(trim(p_tipe_input))
    ELSE 'angka'
  END;
  v_jenis := CASE WHEN lower(trim(COALESCE(p_jenis_shift, 'sebagian'))) = 'penuh' THEN 'penuh' ELSE 'sebagian' END;
  v_sub := CASE WHEN v_jenis = 'penuh' THEN 'full' ELSE 'rutin' END;

  IF p_min_val IS NOT NULL AND p_max_val IS NOT NULL AND p_min_val >= p_max_val THEN
    RAISE EXCEPTION 'Batas Min (%) harus lebih kecil dari Batas Max (%).', p_min_val, p_max_val;
  END IF;

  SELECT COALESCE(MAX(sort_order), 0) + 1
  INTO v_next_order
  FROM public.monitoring_items;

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
    jenis_shift,
    updated_at
  ) VALUES (
    v_code,
    v_name,
    v_group,
    v_sub,
    v_cat,
    trim(COALESCE(p_unit, '')),
    p_min_val,
    p_max_val,
    GREATEST(0, COALESCE(p_margin, 0)),
    v_next_order,
    COALESCE(p_is_active, true),
    v_tipe,
    trim(COALESCE(p_opsi, '')),
    LEAST(4, GREATEST(0, COALESCE(p_desimal, 1))),
    COALESCE(p_kumulatif, false),
    v_jenis,
    now()
  )
  RETURNING * INTO v_inserted;

  INSERT INTO public.audit_logs (
    user_id, username, aksi, modul, table_name, record_id, detail, new_data
  ) VALUES (
    v_user.id,
    v_user.username,
    'CREATE_MONITORING_ITEM',
    'monitoring_suhu',
    'monitoring_items',
    v_inserted.id::text,
    format('Tambah Master Titik %s [%s] (%s · %s)', v_name, v_code, v_group, v_cat),
    to_jsonb(v_inserted)
  );

  RETURN v_inserted;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_admin_create_monitoring_item(
  text, text, text, text, text, numeric, numeric, numeric, text, text, integer, boolean, text, boolean
) TO authenticated;

-- Reload PostgREST schema cache
NOTIFY pgrst, 'reload schema';

COMMIT;
