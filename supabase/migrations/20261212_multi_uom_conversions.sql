-- ============================================================================
-- MTCCore LBI — Multi-Satuan & Konversi Satuan Bertingkat (Maks. 3 Satuan / SKU)
-- Mengacu pada mekanisme Accurate Online:
--   1. `master_spareparts.base_uom_id` (Level 1 = Satuan Dasar / terkecil).
--      Saldo stok (`current_stock`, `min_stock`, `stok_maksimal`, `stok_reservasi`)
--      SELALU disimpan dalam Satuan Dasar.
--   2. `sparepart_uom_conversions` menyimpan maks. 2 baris konversi tambahan
--      (Level 2 & Level 3), sehingga total maks. 3 satuan per SKU.
--   3. Re-basing otomatis (`rpc_rebase_sparepart_base_uom`) ketika user menambah
--      satuan lebih kecil dari satuan dasar awal (mis. KG -> GR, x1000) secara
--      atomik menjaga saldo, harga per satuan dasar, reservasi, dan histori.
--   4. Integrasi konversi otomatis di seluruh RPC transaksi:
--      PR, PO, RO, Koreksi RO, Permintaan Barang, Work Order, Activity Logbook,
--      dan View Rating Harga Vendor (`v_vendor_part_price_matrix`).
-- Idempoten & aman dijalankan berulang di Supabase SQL Editor.
-- ==========a==================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Lengkapi seed UOM umum di `public.uom_units` agar GR, KG, BOX, PCS, dll tersedia
-- ----------------------------------------------------------------------------
INSERT INTO public.uom_units (kode_satuan, nama_satuan, deskripsi)
VALUES
  ('gr', 'Gram', 'Satuan berat dasar (gram)'),
  ('kg', 'Kilogram', 'Satuan berat (1 kg = 1.000 gr)'),
  ('ml', 'Mililiter', 'Satuan volume kecil (mililiter)'),
  ('liter', 'Liter', 'Satuan volume cairan (1 liter = 1.000 ml)'),
  ('pcs', 'Pieces', 'Satuan unit per buah'),
  ('box', 'Box / Kotak', 'Kemasan kotak'),
  ('dus', 'Dus / Karton', 'Kemasan dus besar'),
  ('lusin', 'Lusin', '12 pieces'),
  ('pack', 'Pack', 'Kemasan pak'),
  ('set', 'Set', 'Paket rangkaian komponen'),
  ('unit', 'Unit', 'Satuan perangkat utuh'),
  ('roll', 'Roll / Gulung', 'Kabel, selang, seal tape'),
  ('meter', 'Meter', 'Panjang dalam meter'),
  ('cm', 'Sentimeter', 'Panjang dalam sentimeter'),
  ('btl', 'Botol', 'Kemasan botol'),
  ('kaleng', 'Kaleng', 'Cat, semprotan, cairan'),
  ('lembar', 'Lembar', 'Plat, gasket sheet, filter'),
  ('batang', 'Batang', 'Pipa, besi, profil'),
  ('lot', 'Lot', 'Pekerjaan jasa / borongan')
ON CONFLICT (kode_satuan) DO NOTHING;

-- Pastikan setiap nilai `unit` eksisting di `master_spareparts` punya entri di `uom_units`
INSERT INTO public.uom_units (kode_satuan, nama_satuan, deskripsi)
SELECT DISTINCT
  lower(trim(ms.unit)) AS kode_satuan,
  upper(trim(ms.unit)) AS nama_satuan,
  'Auto-sinkron dari Master Sparepart'
FROM public.master_spareparts ms
WHERE trim(COALESCE(ms.unit, '')) <> ''
  AND NOT EXISTS (
    SELECT 1 FROM public.uom_units u
    WHERE lower(trim(u.kode_satuan)) = lower(trim(ms.unit))
  )
ON CONFLICT (kode_satuan) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 2. Tambahkan `base_uom_id` pada `public.master_spareparts` + sinkronisasi `unit`
-- ----------------------------------------------------------------------------
ALTER TABLE public.master_spareparts
  ADD COLUMN IF NOT EXISTS base_uom_id uuid REFERENCES public.uom_units(id) ON DELETE RESTRICT;

UPDATE public.master_spareparts ms
SET
  base_uom_id = u.id,
  unit = u.kode_satuan
FROM public.uom_units u
WHERE lower(trim(u.kode_satuan)) = lower(trim(COALESCE(NULLIF(ms.unit, ''), 'pcs')))
  AND ms.base_uom_id IS NULL;

-- Fallback jika masih ada baris NULL (arahkan ke 'pcs')
UPDATE public.master_spareparts ms
SET
  base_uom_id = (SELECT id FROM public.uom_units WHERE kode_satuan = 'pcs' LIMIT 1),
  unit = 'pcs'
WHERE ms.base_uom_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_master_spareparts_base_uom ON public.master_spareparts (base_uom_id);

CREATE OR REPLACE FUNCTION public.fn_sync_sparepart_base_uom()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_uom record;
BEGIN
  IF NEW.base_uom_id IS NOT NULL THEN
    SELECT id, kode_satuan INTO v_uom
    FROM public.uom_units
    WHERE id = NEW.base_uom_id;
    IF v_uom.id IS NULL THEN
      RAISE EXCEPTION 'Satuan dasar (base_uom_id) tidak ditemukan di Master Satuan (UOM).';
    END IF;
    NEW.unit := v_uom.kode_satuan;
  ELSE
    SELECT id, kode_satuan INTO v_uom
    FROM public.uom_units
    WHERE lower(trim(kode_satuan)) = lower(trim(COALESCE(NULLIF(NEW.unit, ''), 'pcs')))
    LIMIT 1;
    IF v_uom.id IS NULL THEN
      SELECT id, kode_satuan INTO v_uom
      FROM public.uom_units
      WHERE kode_satuan = 'pcs'
      LIMIT 1;
    END IF;
    IF v_uom.id IS NOT NULL THEN
      NEW.base_uom_id := v_uom.id;
      NEW.unit := v_uom.kode_satuan;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_sparepart_base_uom ON public.master_spareparts;
CREATE TRIGGER trg_sync_sparepart_base_uom
  BEFORE INSERT OR UPDATE ON public.master_spareparts
  FOR EACH ROW EXECUTE FUNCTION public.fn_sync_sparepart_base_uom();

-- ----------------------------------------------------------------------------
-- 3. Tabel Relasional `public.sparepart_uom_conversions` (Maks. 2 Baris = Total 3 Satuan/SKU)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sparepart_uom_conversions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sparepart_id uuid NOT NULL REFERENCES public.master_spareparts(id) ON DELETE CASCADE,
  uom_id uuid NOT NULL REFERENCES public.uom_units(id) ON DELETE RESTRICT,
  conversion_factor numeric(18,6) NOT NULL CHECK (conversion_factor > 0),
  level integer NOT NULL CHECK (level IN (2, 3)),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_sparepart_uom_conv_sku_uom UNIQUE (sparepart_id, uom_id),
  CONSTRAINT uq_sparepart_uom_conv_sku_level UNIQUE (sparepart_id, level)
);

CREATE INDEX IF NOT EXISTS idx_sparepart_uom_conv_sp
  ON public.sparepart_uom_conversions (sparepart_id, level);

-- Validasi ketat anti-duplikat terhadap Satuan Dasar & batas maks 3 satuan per SKU
CREATE OR REPLACE FUNCTION public.fn_validate_sparepart_uom_conversion()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_base_uom_id uuid;
  v_other_count integer;
BEGIN
  IF NEW.conversion_factor IS NULL OR NEW.conversion_factor <= 0 THEN
    RAISE EXCEPTION 'Nilai konversi satuan harus lebih besar dari 0.';
  END IF;

  SELECT base_uom_id INTO v_base_uom_id
  FROM public.master_spareparts
  WHERE id = NEW.sparepart_id;

  IF v_base_uom_id IS NOT NULL AND NEW.uom_id = v_base_uom_id THEN
    RAISE EXCEPTION 'Satuan konversi tidak boleh sama dengan Satuan Dasar SKU.';
  END IF;

  SELECT COUNT(*) INTO v_other_count
  FROM public.sparepart_uom_conversions
  WHERE sparepart_id = NEW.sparepart_id
    AND (TG_OP = 'INSERT' OR id <> NEW.id);

  IF v_other_count >= 2 THEN
    RAISE EXCEPTION 'Maksimal 3 satuan per SKU (1 Satuan Dasar + 2 Satuan Konversi tambahan).';
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_sparepart_uom_conversion ON public.sparepart_uom_conversions;
CREATE TRIGGER trg_validate_sparepart_uom_conversion
  BEFORE INSERT OR UPDATE ON public.sparepart_uom_conversions
  FOR EACH ROW EXECUTE FUNCTION public.fn_validate_sparepart_uom_conversion();

-- RLS & Audit Trigger pada `sparepart_uom_conversions`
ALTER TABLE public.sparepart_uom_conversions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sparepart_uom_conv_select_auth" ON public.sparepart_uom_conversions;
DROP POLICY IF EXISTS "sparepart_uom_conv_insert_ops" ON public.sparepart_uom_conversions;
DROP POLICY IF EXISTS "sparepart_uom_conv_update_ops" ON public.sparepart_uom_conversions;
DROP POLICY IF EXISTS "sparepart_uom_conv_delete_ops" ON public.sparepart_uom_conversions;

CREATE POLICY "sparepart_uom_conv_select_auth"
  ON public.sparepart_uom_conversions FOR SELECT TO authenticated
  USING (public.is_authenticated_active());

CREATE POLICY "sparepart_uom_conv_insert_ops"
  ON public.sparepart_uom_conversions FOR INSERT TO authenticated
  WITH CHECK (public.is_operational_role());

CREATE POLICY "sparepart_uom_conv_update_ops"
  ON public.sparepart_uom_conversions FOR UPDATE TO authenticated
  USING (public.is_operational_role())
  WITH CHECK (public.is_operational_role());

CREATE POLICY "sparepart_uom_conv_delete_ops"
  ON public.sparepart_uom_conversions FOR DELETE TO authenticated
  USING (public.is_operational_role());

DROP TRIGGER IF EXISTS trg_audit_sparepart_uom_conversions ON public.sparepart_uom_conversions;
CREATE TRIGGER trg_audit_sparepart_uom_conversions
  AFTER INSERT OR UPDATE OR DELETE ON public.sparepart_uom_conversions
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_changes();

-- ----------------------------------------------------------------------------
-- 4. Kolom Jejak Satuan Input & Konversi pada Tabel Transaksi
-- ----------------------------------------------------------------------------
ALTER TABLE public.sparepart_transactions
  ADD COLUMN IF NOT EXISTS uom_id uuid REFERENCES public.uom_units(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS input_unit text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS input_qty numeric(14,4),
  ADD COLUMN IF NOT EXISTS conversion_factor numeric(18,6) NOT NULL DEFAULT 1;

ALTER TABLE public.purchase_request_items
  ADD COLUMN IF NOT EXISTS uom_id uuid REFERENCES public.uom_units(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS conversion_factor numeric(18,6) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS qty_base numeric(14,4);

UPDATE public.purchase_request_items
SET qty_base = qty * COALESCE(NULLIF(conversion_factor, 0), 1)
WHERE qty_base IS NULL;

ALTER TABLE public.purchase_order_items
  ADD COLUMN IF NOT EXISTS uom_id uuid REFERENCES public.uom_units(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS conversion_factor numeric(18,6) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS qty_base numeric(14,4);

UPDATE public.purchase_order_items
SET qty_base = qty * COALESCE(NULLIF(conversion_factor, 0), 1)
WHERE qty_base IS NULL;

ALTER TABLE public.receiving_order_items
  ADD COLUMN IF NOT EXISTS uom_id uuid REFERENCES public.uom_units(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS conversion_factor numeric(18,6) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS qty_base numeric(14,4);

UPDATE public.receiving_order_items
SET qty_base = qty_diterima * COALESCE(NULLIF(conversion_factor, 0), 1)
WHERE qty_base IS NULL;

ALTER TABLE public.material_request_items
  ADD COLUMN IF NOT EXISTS uom_id uuid REFERENCES public.uom_units(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS conversion_factor numeric(18,6) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS qty_base numeric(14,4);

UPDATE public.material_request_items
SET qty_base = qty * COALESCE(NULLIF(conversion_factor, 0), 1)
WHERE qty_base IS NULL;

ALTER TABLE public.work_order_parts
  ADD COLUMN IF NOT EXISTS uom_id uuid REFERENCES public.uom_units(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS conversion_factor numeric(18,6) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS qty_base numeric(14,4);

UPDATE public.work_order_parts
SET qty_base = qty * COALESCE(NULLIF(conversion_factor, 0), 1)
WHERE qty_base IS NULL;

-- ----------------------------------------------------------------------------
-- 5. Helper Resolver Faktor Konversi Satuan per SKU (`fn_resolve_sparepart_uom_factor`)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_resolve_sparepart_uom_factor(
  p_sparepart_id uuid,
  p_uom_id uuid DEFAULT NULL,
  p_satuan text DEFAULT NULL
)
RETURNS TABLE (
  uom_id uuid,
  kode_satuan text,
  base_uom_id uuid,
  base_kode_satuan text,
  conversion_factor numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sp record;
  v_conv record;
  v_clean_satuan text := lower(trim(COALESCE(p_satuan, '')));
BEGIN
  SELECT
    ms.id,
    ms.part_code,
    ms.base_uom_id,
    COALESCE(bu.kode_satuan, ms.unit, 'pcs') AS base_code
  INTO v_sp
  FROM public.master_spareparts ms
  LEFT JOIN public.uom_units bu ON bu.id = ms.base_uom_id
  WHERE ms.id = p_sparepart_id;

  IF v_sp.id IS NULL THEN
    RAISE EXCEPTION 'Sparepart tidak ditemukan untuk resolusi satuan.';
  END IF;

  -- Jika tidak ditentukan, gunakan Satuan Dasar (faktor = 1)
  IF p_uom_id IS NULL AND v_clean_satuan = '' THEN
    RETURN QUERY SELECT v_sp.base_uom_id, v_sp.base_code, v_sp.base_uom_id, v_sp.base_code, 1::numeric;
    RETURN;
  END IF;

  -- Cocok dengan Satuan Dasar?
  IF (p_uom_id IS NOT NULL AND p_uom_id = v_sp.base_uom_id)
     OR (p_uom_id IS NULL AND v_clean_satuan = lower(trim(v_sp.base_code))) THEN
    RETURN QUERY SELECT v_sp.base_uom_id, v_sp.base_code, v_sp.base_uom_id, v_sp.base_code, 1::numeric;
    RETURN;
  END IF;

  -- Cari pada daftar konversi satuan milik SKU
  SELECT
    c.uom_id,
    u.kode_satuan,
    c.conversion_factor
  INTO v_conv
  FROM public.sparepart_uom_conversions c
  JOIN public.uom_units u ON u.id = c.uom_id
  WHERE c.sparepart_id = p_sparepart_id
    AND (
      (p_uom_id IS NOT NULL AND c.uom_id = p_uom_id)
      OR (p_uom_id IS NULL AND lower(trim(u.kode_satuan)) = v_clean_satuan)
    )
  LIMIT 1;

  IF v_conv.uom_id IS NOT NULL THEN
    RETURN QUERY SELECT v_conv.uom_id, v_conv.kode_satuan, v_sp.base_uom_id, v_sp.base_code, v_conv.conversion_factor;
    RETURN;
  END IF;

  RAISE EXCEPTION 'Satuan "%" tidak terdaftar pada SKU % (Satuan dasar: %).',
    COALESCE(NULLIF(p_satuan, ''), p_uom_id::text, '-'),
    v_sp.part_code,
    v_sp.base_code;
END;
$$;

GRANT EXECUTE ON FUNCTION public.fn_resolve_sparepart_uom_factor(uuid, uuid, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. RPC Re-Basing Satuan Dasar Otomatis (`rpc_rebase_sparepart_base_uom`)
--    Contoh: Awalnya 1 KG (stok 2.5 KG), ditambah satuan lebih kecil GR (1 KG = 1000 GR)
--    -> Satuan Dasar bergeser ke GR, stok jadi 2500 GR, KG jadi satuan konversi (factor 1000),
--       harga per unit dibagi 1000 agar nilai persediaan tetap identik, dan histori mutasi/reservasi
--       dikalikan 1000 agar tidak terjadi inkonsistensi saldo.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_rebase_sparepart_base_uom(
  p_sparepart_id uuid,
  p_new_base_uom_id uuid,
  p_multiplier numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_user_name text;
  v_sp record;
  v_old_uom record;
  v_new_uom record;
  v_existing_conv_count integer;
  v_already_conv_id uuid;
  v_next_level integer;
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak: role Anda tidak diizinkan mengubah Satuan Dasar sparepart.';
  END IF;

  IF p_sparepart_id IS NULL OR p_new_base_uom_id IS NULL THEN
    RAISE EXCEPTION 'Sparepart dan Satuan Dasar baru wajib dipilih.';
  END IF;

  IF p_multiplier IS NULL OR p_multiplier <= 1 THEN
    RAISE EXCEPTION 'Faktor pengali re-base ke satuan lebih kecil harus lebih besar dari 1 (contoh: 1 KG = 1000 GR -> isi 1000).';
  END IF;

  v_user_id := public.get_current_app_user_id();
  SELECT full_name INTO v_user_name FROM public.users WHERE id = v_user_id;

  -- Kunci baris SKU secara eksklusif (FOR UPDATE)
  SELECT * INTO v_sp
  FROM public.master_spareparts
  WHERE id = p_sparepart_id
  FOR UPDATE;

  IF v_sp.id IS NULL THEN
    RAISE EXCEPTION 'Master sparepart tidak ditemukan.';
  END IF;

  IF v_sp.base_uom_id = p_new_base_uom_id THEN
    RAISE EXCEPTION 'Satuan Dasar baru sama dengan Satuan Dasar saat ini.';
  END IF;

  SELECT id, kode_satuan, nama_satuan INTO v_old_uom
  FROM public.uom_units
  WHERE id = v_sp.base_uom_id;

  SELECT id, kode_satuan, nama_satuan INTO v_new_uom
  FROM public.uom_units
  WHERE id = p_new_base_uom_id;

  IF v_new_uom.id IS NULL THEN
    RAISE EXCEPTION 'Satuan Dasar baru tidak ditemukan di Master Satuan (UOM).';
  END IF;

  -- Cek jika satuan baru sebelumnya sudah ada di tabel konversi -> hapus dulu agar tidak bentrok
  SELECT id INTO v_already_conv_id
  FROM public.sparepart_uom_conversions
  WHERE sparepart_id = p_sparepart_id AND uom_id = p_new_base_uom_id
  FOR UPDATE;

  IF v_already_conv_id IS NOT NULL THEN
    DELETE FROM public.sparepart_uom_conversions WHERE id = v_already_conv_id;
  END IF;

  SELECT COUNT(*) INTO v_existing_conv_count
  FROM public.sparepart_uom_conversions
  WHERE sparepart_id = p_sparepart_id;

  -- Setelah re-base, satuan dasar lama akan menjadi 1 baris konversi tambahan -> total baris konversi maks 2
  IF v_existing_conv_count >= 2 THEN
    RAISE EXCEPTION 'Tidak dapat re-base karena SKU % sudah memiliki 3 satuan (maksimal). Hapus salah satu satuan konversi terlebih dahulu.', v_sp.part_code;
  END IF;

  -- 1. Sesuaikan seluruh konversi existing (shift ke level 3 bila perlu & kalikan factor dengan p_multiplier)
  IF v_existing_conv_count = 1 THEN
    UPDATE public.sparepart_uom_conversions
    SET
      level = 3,
      conversion_factor = ROUND(conversion_factor * p_multiplier, 6),
      updated_at = now()
    WHERE sparepart_id = p_sparepart_id;
    v_next_level := 2;
  ELSE
    v_next_level := 2;
  END IF;

  -- 2. Update saldo & harga per satuan dasar di `master_spareparts`
  UPDATE public.master_spareparts
  SET
    base_uom_id = v_new_uom.id,
    unit = v_new_uom.kode_satuan,
    current_stock = ROUND(COALESCE(current_stock, 0) * p_multiplier, 4),
    min_stock = ROUND(COALESCE(min_stock, 0) * p_multiplier, 4),
    stok_maksimal = ROUND(COALESCE(stok_maksimal, 0) * p_multiplier, 4),
    stok_reservasi = ROUND(COALESCE(stok_reservasi, 0) * p_multiplier, 4),
    unit_price = ROUND(COALESCE(unit_price, 0) / p_multiplier, 4),
    harga_po_terakhir = ROUND(COALESCE(harga_po_terakhir, 0) / p_multiplier, 4),
    harga_valid = ROUND(COALESCE(harga_valid, 0) / p_multiplier, 4),
    tgl_update_stok = now(),
    updated_at = now()
  WHERE id = p_sparepart_id;

  -- 3. Daftarkan satuan dasar lama sebagai Satuan Konversi Level 2 (1 [old_base] = p_multiplier [new_base])
  IF v_old_uom.id IS NOT NULL THEN
    INSERT INTO public.sparepart_uom_conversions (
      sparepart_id,
      uom_id,
      conversion_factor,
      level
    ) VALUES (
      p_sparepart_id,
      v_old_uom.id,
      p_multiplier,
      v_next_level
    );
  END IF;

  -- 4. Sesuaikan histori mutasi stok & reservasi agar konsisten dalam Satuan Dasar baru
  UPDATE public.sparepart_transactions
  SET
    input_qty = COALESCE(input_qty, qty),
    input_unit = CASE WHEN trim(COALESCE(input_unit, '')) = '' THEN COALESCE(v_old_uom.kode_satuan, v_sp.unit) ELSE input_unit END,
    uom_id = COALESCE(uom_id, v_old_uom.id),
    qty = ROUND(COALESCE(qty, 0) * p_multiplier, 4),
    masuk = ROUND(COALESCE(masuk, 0) * p_multiplier, 4),
    keluar = ROUND(COALESCE(keluar, 0) * p_multiplier, 4),
    conversion_factor = ROUND(COALESCE(NULLIF(conversion_factor, 0), 1) * p_multiplier, 6)
  WHERE sparepart_id = p_sparepart_id;

  UPDATE public.sparepart_reservations
  SET
    qty = ROUND(COALESCE(qty, 0) * p_multiplier, 4),
    updated_at = now()
  WHERE sparepart_id = p_sparepart_id;

  UPDATE public.purchase_request_items
  SET
    conversion_factor = ROUND(COALESCE(NULLIF(conversion_factor, 0), 1) * p_multiplier, 6),
    qty_base = ROUND(COALESCE(qty_base, qty) * p_multiplier, 4)
  WHERE sparepart_id = p_sparepart_id;

  UPDATE public.purchase_order_items
  SET
    conversion_factor = ROUND(COALESCE(NULLIF(conversion_factor, 0), 1) * p_multiplier, 6),
    qty_base = ROUND(COALESCE(qty_base, qty) * p_multiplier, 4)
  WHERE sparepart_id = p_sparepart_id;

  UPDATE public.receiving_order_items
  SET
    conversion_factor = ROUND(COALESCE(NULLIF(conversion_factor, 0), 1) * p_multiplier, 6),
    qty_base = ROUND(COALESCE(qty_base, qty_diterima) * p_multiplier, 4)
  WHERE sparepart_id = p_sparepart_id;

  UPDATE public.material_request_items
  SET
    conversion_factor = ROUND(COALESCE(NULLIF(conversion_factor, 0), 1) * p_multiplier, 6),
    qty_base = ROUND(COALESCE(qty_base, qty) * p_multiplier, 4)
  WHERE sparepart_id = p_sparepart_id;

  UPDATE public.work_order_parts
  SET
    conversion_factor = ROUND(COALESCE(NULLIF(conversion_factor, 0), 1) * p_multiplier, 6),
    qty_base = ROUND(COALESCE(qty_base, qty) * p_multiplier, 4)
  WHERE sparepart_id = p_sparepart_id;

  -- 5. Catat jejak audit khusus Re-base UOM
  INSERT INTO public.audit_logs (
    user_id, username, aksi, modul, table_name, record_id, detail, old_data, new_data
  ) VALUES (
    v_user_id,
    COALESCE(v_user_name, 'system'),
    'REBASE_UOM',
    'master_spareparts',
    'master_spareparts',
    p_sparepart_id::text,
    format('Re-base Satuan Dasar %s: %s -> %s (1 %s = %s %s)',
      v_sp.part_code,
      COALESCE(v_old_uom.kode_satuan, v_sp.unit),
      v_new_uom.kode_satuan,
      COALESCE(v_old_uom.kode_satuan, v_sp.unit),
      p_multiplier,
      v_new_uom.kode_satuan
    ),
    jsonb_build_object(
      'base_uom_id', v_sp.base_uom_id,
      'unit', v_sp.unit,
      'current_stock', v_sp.current_stock,
      'unit_price', v_sp.unit_price
    ),
    jsonb_build_object(
      'base_uom_id', v_new_uom.id,
      'unit', v_new_uom.kode_satuan,
      'multiplier', p_multiplier,
      'new_stock', ROUND(COALESCE(v_sp.current_stock, 0) * p_multiplier, 4),
      'new_unit_price', ROUND(COALESCE(v_sp.unit_price, 0) / p_multiplier, 4)
    )
  );

  RETURN jsonb_build_object(
    'sparepart_id', p_sparepart_id,
    'old_base_unit', COALESCE(v_old_uom.kode_satuan, v_sp.unit),
    'new_base_unit', v_new_uom.kode_satuan,
    'multiplier', p_multiplier,
    'new_stock', ROUND(COALESCE(v_sp.current_stock, 0) * p_multiplier, 4)
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 7. RPC Simpan Master Sparepart + Multi-Satuan Atomik (`rpc_save_sparepart_with_uoms`)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_save_sparepart_with_uoms(
  p_sparepart jsonb,
  p_base_uom_id uuid,
  p_conversions jsonb DEFAULT '[]'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid := NULLIF(trim(COALESCE(p_sparepart ->> 'id', '')), '')::uuid;
  v_existing record;
  v_has_tx boolean := false;
  v_base_uom record;
  v_conv_count integer := 0;
  v_elem jsonb;
  v_conv_uom_id uuid;
  v_conv_factor numeric;
  v_level integer := 2;
  v_seen_uoms uuid[] := ARRAY[]::uuid[];
  v_part_code text := upper(trim(COALESCE(p_sparepart ->> 'part_code', '')));
  v_part_name text := trim(COALESCE(p_sparepart ->> 'part_name', ''));
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak: role Anda tidak diizinkan menyimpan Master Sparepart.';
  END IF;

  IF v_part_code = '' OR v_part_name = '' THEN
    RAISE EXCEPTION 'Kode barang dan nama sparepart wajib diisi.';
  END IF;

  SELECT id, kode_satuan INTO v_base_uom
  FROM public.uom_units
  WHERE id = p_base_uom_id;

  IF v_base_uom.id IS NULL THEN
    RAISE EXCEPTION 'Satuan Dasar (Base UOM) wajib dipilih dari daftar satuan aktif.';
  END IF;

  IF jsonb_typeof(COALESCE(p_conversions, '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'Format daftar konversi satuan tidak valid.';
  END IF;

  v_conv_count := jsonb_array_length(COALESCE(p_conversions, '[]'::jsonb));
  IF v_conv_count > 2 THEN
    RAISE EXCEPTION 'Maksimal 3 satuan per SKU (1 Satuan Dasar + 2 Satuan Konversi tambahan).';
  END IF;

  v_seen_uoms := ARRAY[v_base_uom.id];

  -- Validasi seluruh baris konversi sebelum mutasi
  FOR v_elem IN SELECT * FROM jsonb_array_elements(COALESCE(p_conversions, '[]'::jsonb))
  LOOP
    v_conv_uom_id := NULLIF(trim(COALESCE(v_elem ->> 'uom_id', '')), '')::uuid;
    v_conv_factor := COALESCE((v_elem ->> 'conversion_factor')::numeric, 0);

    IF v_conv_uom_id IS NULL THEN
      RAISE EXCEPTION 'Setiap baris satuan tambahan wajib memilih satuan.';
    END IF;
    IF v_conv_factor <= 0 THEN
      RAISE EXCEPTION 'Nilai konversi satuan harus lebih besar dari 0.';
    END IF;
    IF v_conv_uom_id = ANY(v_seen_uoms) THEN
      RAISE EXCEPTION 'Terdapat duplikasi satuan dalam 1 SKU. Setiap satuan hanya boleh dipilih sekali.';
    END IF;

    v_seen_uoms := array_append(v_seen_uoms, v_conv_uom_id);
  END LOOP;

  IF v_id IS NULL THEN
    INSERT INTO public.master_spareparts (
      id_item,
      part_code,
      kode_sku_accurate,
      part_name,
      category,
      jenis,
      base_uom_id,
      unit,
      merk_spek,
      current_stock,
      min_stock,
      stok_maksimal,
      unit_price,
      rack_location,
      area_mesin,
      lacak_stok,
      status,
      verifikasi,
      tgl_verifikasi,
      catatan,
      updated_at
    ) VALUES (
      NULLIF(trim(COALESCE(p_sparepart ->> 'id_item', '')), ''),
      v_part_code,
      trim(COALESCE(p_sparepart ->> 'kode_sku_accurate', '')),
      v_part_name,
      COALESCE(NULLIF(trim(COALESCE(p_sparepart ->> 'category', '')), ''), 'Sparepart Mesin'),
      COALESCE(NULLIF(trim(COALESCE(p_sparepart ->> 'jenis', '')), ''), 'Sparepart'),
      v_base_uom.id,
      v_base_uom.kode_satuan,
      trim(COALESCE(p_sparepart ->> 'merk_spek', '')),
      GREATEST(0, COALESCE((p_sparepart ->> 'current_stock')::numeric, 0)),
      GREATEST(0, COALESCE((p_sparepart ->> 'min_stock')::numeric, 0)),
      GREATEST(0, COALESCE((p_sparepart ->> 'stok_maksimal')::numeric, 0)),
      GREATEST(0, COALESCE((p_sparepart ->> 'unit_price')::numeric, 0)),
      trim(COALESCE(p_sparepart ->> 'rack_location', '')),
      trim(COALESCE(p_sparepart ->> 'area_mesin', '')),
      COALESCE((p_sparepart ->> 'lacak_stok')::boolean, true),
      COALESCE(NULLIF(trim(COALESCE(p_sparepart ->> 'status', '')), ''), 'Aktif'),
      COALESCE(NULLIF(trim(COALESCE(p_sparepart ->> 'verifikasi', '')), ''), 'Belum'),
      NULLIF(trim(COALESCE(p_sparepart ->> 'tgl_verifikasi', '')), '')::date,
      trim(COALESCE(p_sparepart ->> 'catatan', '')),
      now()
    )
    RETURNING id INTO v_id;
  ELSE
    SELECT id, base_uom_id, current_stock, COALESCE(stok_reservasi, 0) AS stok_reservasi
    INTO v_existing
    FROM public.master_spareparts
    WHERE id = v_id
    FOR UPDATE;

    IF v_existing.id IS NULL THEN
      RAISE EXCEPTION 'Master sparepart tidak ditemukan.';
    END IF;

    -- Guard Integritas Saldo: cegah penggantian Satuan Dasar mentah pada SKU yang sudah berstok/bertransaksi
    IF v_existing.base_uom_id IS NOT NULL AND v_existing.base_uom_id IS DISTINCT FROM v_base_uom.id THEN
      SELECT EXISTS (
        SELECT 1 FROM public.sparepart_transactions WHERE sparepart_id = v_id
      ) INTO v_has_tx;

      IF COALESCE(v_existing.current_stock, 0) > 0 OR v_existing.stok_reservasi > 0 OR v_has_tx THEN
        RAISE EXCEPTION 'Satuan Dasar tidak dapat diganti langsung karena SKU sudah memiliki stok atau histori transaksi. Gunakan fitur "Ubah ke Satuan Lebih Kecil (Re-base)" agar saldo dan histori terkonversi otomatis.';
      END IF;
    END IF;

    -- Bersihkan konversi lama lebih dulu agar aman bila menukar base UOM pada SKU baru (stok 0)
    DELETE FROM public.sparepart_uom_conversions WHERE sparepart_id = v_id;

    UPDATE public.master_spareparts
    SET
      id_item = COALESCE(NULLIF(trim(COALESCE(p_sparepart ->> 'id_item', '')), ''), id_item),
      part_code = v_part_code,
      kode_sku_accurate = trim(COALESCE(p_sparepart ->> 'kode_sku_accurate', '')),
      part_name = v_part_name,
      category = COALESCE(NULLIF(trim(COALESCE(p_sparepart ->> 'category', '')), ''), category),
      jenis = COALESCE(NULLIF(trim(COALESCE(p_sparepart ->> 'jenis', '')), ''), jenis),
      base_uom_id = v_base_uom.id,
      unit = v_base_uom.kode_satuan,
      merk_spek = trim(COALESCE(p_sparepart ->> 'merk_spek', '')),
      current_stock = GREATEST(0, COALESCE((p_sparepart ->> 'current_stock')::numeric, current_stock)),
      min_stock = GREATEST(0, COALESCE((p_sparepart ->> 'min_stock')::numeric, min_stock)),
      stok_maksimal = GREATEST(0, COALESCE((p_sparepart ->> 'stok_maksimal')::numeric, stok_maksimal)),
      unit_price = GREATEST(0, COALESCE((p_sparepart ->> 'unit_price')::numeric, unit_price)),
      rack_location = trim(COALESCE(p_sparepart ->> 'rack_location', '')),
      area_mesin = trim(COALESCE(p_sparepart ->> 'area_mesin', '')),
      lacak_stok = COALESCE((p_sparepart ->> 'lacak_stok')::boolean, lacak_stok),
      status = COALESCE(NULLIF(trim(COALESCE(p_sparepart ->> 'status', '')), ''), status),
      verifikasi = COALESCE(NULLIF(trim(COALESCE(p_sparepart ->> 'verifikasi', '')), ''), verifikasi),
      tgl_verifikasi = NULLIF(trim(COALESCE(p_sparepart ->> 'tgl_verifikasi', '')), '')::date,
      catatan = trim(COALESCE(p_sparepart ->> 'catatan', '')),
      updated_at = now()
    WHERE id = v_id;
  END IF;

  -- Simpan ulang daftar konversi satuan tambahan secara atomik
  DELETE FROM public.sparepart_uom_conversions WHERE sparepart_id = v_id;

  v_level := 2;
  FOR v_elem IN SELECT * FROM jsonb_array_elements(COALESCE(p_conversions, '[]'::jsonb))
  LOOP
    INSERT INTO public.sparepart_uom_conversions (
      sparepart_id,
      uom_id,
      conversion_factor,
      level
    ) VALUES (
      v_id,
      (v_elem ->> 'uom_id')::uuid,
      (v_elem ->> 'conversion_factor')::numeric,
      v_level
    );
    v_level := v_level + 1;
  END LOOP;

  RETURN v_id;
END;
$$;

-- ----------------------------------------------------------------------------
-- 8. Perbarui Helper Potong Stok Atomik (`fn_deduct_sparepart_stock`) dengan Konversi Multi-Satuan
--    (Tetap backward-compatible karena `p_satuan` & `p_uom_id` memiliki DEFAULT NULL)
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.fn_deduct_sparepart_stock(uuid, numeric, uuid, text, text, text, text, text, uuid);

CREATE OR REPLACE FUNCTION public.fn_deduct_sparepart_stock(
  p_sparepart_id uuid,
  p_qty numeric,
  p_work_order_id uuid DEFAULT NULL,
  p_doc_no text DEFAULT '',
  p_ref_id text DEFAULT '',
  p_area_mesin text DEFAULT '',
  p_oleh text DEFAULT '',
  p_notes text DEFAULT '',
  p_user_id uuid DEFAULT NULL,
  p_satuan text DEFAULT NULL,
  p_uom_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_part record;
  v_uom_res record;
  v_qty_base numeric;
  v_allow_minus boolean := false;
  v_allow_raw text;
  v_avail numeric;
  v_tx_id uuid;
  v_next_seq integer;
  v_mutasi_code text;
  v_final_notes text;
BEGIN
  IF p_qty IS NULL OR p_qty <= 0 THEN
    RAISE EXCEPTION 'Qty pemakaian sparepart harus lebih dari 0.';
  END IF;

  SELECT value #>> '{}' INTO v_allow_raw
  FROM public.app_settings
  WHERE key = 'GDK_IZINKAN_MINUS'
  LIMIT 1;

  v_allow_minus := lower(COALESCE(v_allow_raw, 'tidak')) IN ('ya', 'true', '1');

  SELECT
    id, part_code, part_name, unit, base_uom_id,
    current_stock, COALESCE(stok_reservasi, 0) AS stok_reservasi,
    COALESCE(lacak_stok, true) AS lacak_stok
  INTO v_part
  FROM public.master_spareparts
  WHERE id = p_sparepart_id
  FOR UPDATE;

  IF v_part.id IS NULL THEN
    RAISE EXCEPTION 'Sparepart tidak ditemukan.';
  END IF;

  SELECT * INTO v_uom_res
  FROM public.fn_resolve_sparepart_uom_factor(v_part.id, p_uom_id, p_satuan);

  v_qty_base := ROUND(p_qty * v_uom_res.conversion_factor, 4);

  IF v_part.lacak_stok THEN
    v_avail := COALESCE(v_part.current_stock, 0) - COALESCE(v_part.stok_reservasi, 0);
    IF NOT v_allow_minus AND v_avail < v_qty_base THEN
      RAISE EXCEPTION 'Stok % (%) tidak mencukupi. Tersedia: % %, diminta: % % (= % %).',
        v_part.part_name,
        v_part.part_code,
        v_avail,
        v_uom_res.base_kode_satuan,
        p_qty,
        v_uom_res.kode_satuan,
        v_qty_base,
        v_uom_res.base_kode_satuan;
    END IF;

    UPDATE public.master_spareparts
    SET
      current_stock = ROUND(COALESCE(current_stock, 0) - v_qty_base, 4),
      tgl_update_stok = now(),
      updated_at = now()
    WHERE id = v_part.id;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('mov_code_gen'));
  SELECT COALESCE(MAX((regexp_match(id_mutasi, '(\d+)$'))[1]::integer), 0) + 1
  INTO v_next_seq
  FROM public.sparepart_transactions
  WHERE id_mutasi ~ '^MOV-\d+$';
  v_mutasi_code := 'MOV-' || lpad(v_next_seq::text, 6, '0');

  v_final_notes := COALESCE(p_notes, '');
  IF v_uom_res.conversion_factor <> 1 THEN
    v_final_notes := trim(v_final_notes || format(' [%s %s = %s %s]', p_qty, v_uom_res.kode_satuan, v_qty_base, v_uom_res.base_kode_satuan));
  END IF;

  INSERT INTO public.sparepart_transactions (
    id_mutasi,
    tanggal_transaksi,
    sparepart_id,
    work_order_id,
    tx_type,
    qty,
    masuk,
    keluar,
    uom_id,
    input_unit,
    input_qty,
    conversion_factor,
    doc_no,
    ref_id,
    area_mesin,
    oleh_penerima,
    notes,
    created_by
  ) VALUES (
    v_mutasi_code,
    (now() AT TIME ZONE 'Asia/Jakarta')::date,
    v_part.id,
    p_work_order_id,
    'OUT',
    v_qty_base,
    0,
    v_qty_base,
    v_uom_res.uom_id,
    v_uom_res.kode_satuan,
    p_qty,
    v_uom_res.conversion_factor,
    COALESCE(p_doc_no, ''),
    COALESCE(p_ref_id, ''),
    COALESCE(p_area_mesin, ''),
    COALESCE(p_oleh, ''),
    v_final_notes,
    p_user_id
  )
  RETURNING id INTO v_tx_id;

  RETURN v_tx_id;
END;
$$;

-- ----------------------------------------------------------------------------
-- 9. Perbarui RPC Pembelian Gudangku: PR, PO, RO & Koreksi RO agar sadar Multi-Satuan
-- ----------------------------------------------------------------------------

-- 9A. `rpc_gudang_create_pr`: Validasi satuan SKU + simpan `uom_id`, `conversion_factor`, `qty_base`
CREATE OR REPLACE FUNCTION public.rpc_gudang_create_pr(
  p_tgl_pengajuan date DEFAULT NULL,
  p_proyek text DEFAULT '',
  p_keterangan text DEFAULT '',
  p_items jsonb DEFAULT '[]'::jsonb,
  p_diajukan_oleh text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_user_name text;
  v_submitter text;
  v_tgl date := COALESCE(p_tgl_pengajuan, (now() AT TIME ZONE 'Asia/Jakarta')::date);
  v_year_int integer := EXTRACT(YEAR FROM v_tgl)::integer;
  v_year text := to_char(v_tgl, 'YYYY');
  v_total_in_year integer;
  v_next_req integer;
  v_req_code text;
  v_pr_id uuid;
  v_next_prl integer;
  v_prl_code text;
  v_item jsonb;
  v_part record;
  v_uom_res record;
  v_qty numeric;
  v_harga numeric;
  v_jenis text;
  v_nama text;
  v_satuan text;
  v_uom_id uuid;
  v_factor numeric;
  v_mri_id uuid;
  v_count integer := 0;
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak: role Anda tidak diizinkan membuat Purchase Request.';
  END IF;

  PERFORM public.fn_check_gudang_lock_date(v_tgl);

  v_user_id := public.get_current_app_user_id();
  SELECT full_name INTO v_user_name FROM public.users WHERE id = v_user_id;
  v_user_name := COALESCE(v_user_name, 'User MTC');
  v_submitter := COALESCE(NULLIF(trim(COALESCE(p_diajukan_oleh, '')), ''), v_user_name);

  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Minimal 1 baris barang wajib diisi pada Purchase Request.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('pr_req_code_' || v_year));

  SELECT COUNT(*)::integer INTO v_total_in_year
  FROM public.purchase_requests
  WHERE COALESCE(req_year, EXTRACT(YEAR FROM tgl_pengajuan)::integer) = v_year_int;

  SELECT s.n INTO v_next_req
  FROM generate_series(1, v_total_in_year + 1) AS s(n)
  WHERE NOT EXISTS (
    SELECT 1
    FROM public.purchase_requests pr
    WHERE (
        COALESCE(pr.req_year, EXTRACT(YEAR FROM pr.tgl_pengajuan)::integer) = v_year_int
        AND COALESCE(pr.req_seq, NULLIF((regexp_match(pr.req_code, '(\d+)$'))[1], '')::integer) = s.n
      )
      OR pr.req_code = format('REQ-%s-%s', v_year, lpad(s.n::text, 4, '0'))
  )
  ORDER BY s.n ASC
  LIMIT 1;

  v_req_code := format('REQ-%s-%s', v_year, lpad(v_next_req::text, 4, '0'));

  INSERT INTO public.purchase_requests (
    req_code, req_year, req_seq, tgl_pengajuan, diajukan_user_id, diajukan_oleh, proyek, keterangan, status
  ) VALUES (
    v_req_code, v_year_int, v_next_req, v_tgl, v_user_id, v_submitter,
    trim(COALESCE(p_proyek, '')), trim(COALESCE(p_keterangan, '')), 'Menunggu acc'
  )
  RETURNING id INTO v_pr_id;

  PERFORM pg_advisory_xact_lock(hashtext('pr_line_code_gen'));
  SELECT COALESCE(MAX((regexp_match(pr_line_code, '(\d+)$'))[1]::integer), 0)
  INTO v_next_prl
  FROM public.purchase_request_items
  WHERE pr_line_code ~ '^PRL-\d+$';

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := COALESCE((v_item ->> 'qty')::numeric, 0);
    IF v_qty <= 0 THEN
      RAISE EXCEPTION 'Qty setiap baris PR harus lebih dari 0.';
    END IF;

    v_harga := GREATEST(0, COALESCE((v_item ->> 'harga_estimasi')::numeric, 0));
    v_part := NULL;
    v_uom_id := NULL;
    v_factor := 1;

    IF NULLIF(trim(COALESCE(v_item ->> 'sparepart_id', '')), '') IS NOT NULL THEN
      SELECT id, id_item, part_code, kode_sku_accurate, part_name, jenis, unit, base_uom_id
      INTO v_part
      FROM public.master_spareparts
      WHERE id = (v_item ->> 'sparepart_id')::uuid;
    END IF;

    v_nama := COALESCE(NULLIF(trim(COALESCE(v_item ->> 'nama_barang', '')), ''), v_part.part_name);
    IF v_nama IS NULL OR v_nama = '' THEN
      RAISE EXCEPTION 'Nama barang pada baris PR wajib diisi.';
    END IF;

    v_jenis := COALESCE(NULLIF(trim(COALESCE(v_item ->> 'jenis', '')), ''), v_part.jenis, 'Sparepart');
    IF v_jenis NOT IN ('Sparepart', 'Consumable', 'Tool', 'Jasa', 'Project') THEN
      v_jenis := 'Sparepart';
    END IF;

    IF v_part.id IS NOT NULL THEN
      SELECT * INTO v_uom_res
      FROM public.fn_resolve_sparepart_uom_factor(
        v_part.id,
        NULLIF(trim(COALESCE(v_item ->> 'uom_id', '')), '')::uuid,
        NULLIF(trim(COALESCE(v_item ->> 'satuan', '')), '')
      );
      v_uom_id := v_uom_res.uom_id;
      v_satuan := v_uom_res.kode_satuan;
      v_factor := v_uom_res.conversion_factor;
    ELSE
      v_satuan := COALESCE(NULLIF(trim(COALESCE(v_item ->> 'satuan', '')), ''), 'pcs');
      v_uom_id := NULLIF(trim(COALESCE(v_item ->> 'uom_id', '')), '')::uuid;
      v_factor := 1;
    END IF;

    v_next_prl := v_next_prl + 1;
    v_prl_code := 'PRL-' || lpad(v_next_prl::text, 6, '0');
    v_mri_id := NULLIF(trim(COALESCE(v_item ->> 'material_request_item_id', '')), '')::uuid;

    INSERT INTO public.purchase_request_items (
      pr_id, pr_line_code, sparepart_id, id_item, part_code, kode_sku_accurate,
      nama_barang, jenis, tipe_item, proyek, mesin,
      qty, satuan, uom_id, conversion_factor, qty_base,
      harga_estimasi, total_estimasi, keterangan, status, material_request_item_id
    ) VALUES (
      v_pr_id, v_prl_code, v_part.id,
      COALESCE(v_part.id_item, ''),
      COALESCE(v_part.part_code, trim(COALESCE(v_item ->> 'part_code', ''))),
      COALESCE(v_part.kode_sku_accurate, trim(COALESCE(v_item ->> 'kode_sku_accurate', ''))),
      v_nama, v_jenis,
      COALESCE(NULLIF(trim(COALESCE(v_item ->> 'tipe_item', '')), ''), 'Rutin'),
      COALESCE(NULLIF(trim(COALESCE(v_item ->> 'proyek', '')), ''), trim(COALESCE(p_proyek, ''))),
      trim(COALESCE(v_item ->> 'mesin', '')),
      v_qty, v_satuan, v_uom_id, v_factor, ROUND(v_qty * v_factor, 4),
      v_harga, ROUND(v_qty * v_harga, 2),
      trim(COALESCE(v_item ->> 'keterangan', '')),
      'Menunggu acc', v_mri_id
    );

    IF v_mri_id IS NOT NULL THEN
      UPDATE public.material_request_items
      SET nomor_pr_dibuat = v_req_code, updated_at = now()
      WHERE id = v_mri_id;
    END IF;

    v_count := v_count + 1;
  END LOOP;

  INSERT INTO public.notifications (
    target_audience, judul, pesan, tautan_modul, ref_id, tipe, created_by
  ) VALUES (
    '["super_admin","admin","admin_wh"]'::jsonb,
    format('Pengajuan PR Baru %s Menunggu Nomor PR', v_req_code),
    format('Diajukan oleh %s (%s baris barang).', v_submitter, v_count),
    'gdk_purchasing', v_req_code, 'info', v_user_id
  );

  RETURN jsonb_build_object('id', v_pr_id, 'req_code', v_req_code, 'req_seq', v_next_req, 'item_count', v_count);
END;
$$;

-- 9B. `rpc_gudang_create_po`: Tetap kunci identitas barang PR (Split PO), dukung pemilihan satuan SKU + konversi qty_base
CREATE OR REPLACE FUNCTION public.rpc_gudang_create_po(
  p_nomor_po text,
  p_tgl_po date DEFAULT NULL,
  p_est_tiba date DEFAULT NULL,
  p_vendor_id uuid DEFAULT NULL,
  p_penyedia text DEFAULT '',
  p_ppn_enabled boolean DEFAULT true,
  p_ppn_pct numeric DEFAULT 11,
  p_nomor_pa text DEFAULT '',
  p_tgl_pa date DEFAULT NULL,
  p_keterangan text DEFAULT '',
  p_items jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_user_name text;
  v_no_po text := trim(COALESCE(p_nomor_po, ''));
  v_tgl_po date := COALESCE(p_tgl_po, (now() AT TIME ZONE 'Asia/Jakarta')::date);
  v_vendor_name text := trim(COALESCE(p_penyedia, ''));
  v_po_id uuid;
  v_primary_pr_id uuid := NULL;
  v_next_pol integer;
  v_pol_code text;
  v_item jsonb;
  v_pr_item record;
  v_pr_hdr record;
  v_part record;
  v_uom_res record;
  v_qty numeric;
  v_qty_base numeric;
  v_qty_pr_equiv numeric;
  v_harga numeric;
  v_diskon numeric;
  v_line_sub numeric;
  v_line_ppn numeric;
  v_line_tot numeric;
  v_sum_sub numeric := 0;
  v_sum_ppn numeric := 0;
  v_sum_tot numeric := 0;
  v_durasi_pr_po integer;
  v_pr_ids uuid[] := ARRAY[]::uuid[];
  v_pr_loop uuid;
  v_pr_all_done boolean;
  v_pr_any_po boolean;
  v_locked_part_id uuid;
  v_locked_id_item text;
  v_locked_part_code text;
  v_locked_nama text;
  v_locked_jenis text;
  v_locked_satuan text;
  v_locked_uom_id uuid;
  v_locked_factor numeric;
  v_pr_factor numeric;
BEGIN
  IF NOT public.is_gudang_approver() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin, Super Admin, atau Admin WH yang dapat membuat Purchase Order.';
  END IF;

  IF v_no_po = '' THEN
    RAISE EXCEPTION 'Nomor PO wajib diisi.';
  END IF;

  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Minimal 1 baris barang wajib diisi pada Purchase Order.';
  END IF;

  PERFORM public.fn_check_gudang_lock_date(v_tgl_po);

  IF p_vendor_id IS NOT NULL THEN
    SELECT nama_vendor INTO v_vendor_name FROM public.vendors WHERE id = p_vendor_id;
  END IF;

  IF COALESCE(v_vendor_name, '') = '' THEN
    RAISE EXCEPTION 'Vendor / Penyedia wajib dipilih.';
  END IF;

  v_user_id := public.get_current_app_user_id();
  SELECT full_name INTO v_user_name FROM public.users WHERE id = v_user_id;
  v_user_name := COALESCE(v_user_name, 'Admin Gudang');

  INSERT INTO public.purchase_orders (
    nomor_po, tgl_po, est_tiba, vendor_id, penyedia, ppn_enabled, ppn_pct,
    nomor_pa, tgl_pa, keterangan, status, created_by, created_by_name
  ) VALUES (
    v_no_po, v_tgl_po, p_est_tiba, p_vendor_id, v_vendor_name,
    COALESCE(p_ppn_enabled, true), GREATEST(0, LEAST(100, COALESCE(p_ppn_pct, 11))),
    trim(COALESCE(p_nomor_pa, '')), p_tgl_pa, trim(COALESCE(p_keterangan, '')),
    'Belum diterima', v_user_id, v_user_name
  )
  RETURNING id INTO v_po_id;

  PERFORM pg_advisory_xact_lock(hashtext('po_line_code_gen'));
  SELECT COALESCE(MAX((regexp_match(po_line_code, '(\d+)$'))[1]::integer), 0)
  INTO v_next_pol
  FROM public.purchase_order_items
  WHERE po_line_code ~ '^POL-\d+$';

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := COALESCE((v_item ->> 'qty')::numeric, 0);
    v_harga := GREATEST(0, COALESCE((v_item ->> 'harga_satuan')::numeric, 0));
    v_diskon := GREATEST(0, COALESCE((v_item ->> 'diskon')::numeric, 0));

    IF v_qty <= 0 THEN
      RAISE EXCEPTION 'Qty baris PO harus lebih dari 0.';
    END IF;

    v_pr_item := NULL;
    v_pr_hdr := NULL;
    v_part := NULL;
    v_durasi_pr_po := NULL;
    v_locked_uom_id := NULL;
    v_locked_factor := 1;

    IF NULLIF(trim(COALESCE(v_item ->> 'pr_item_id', '')), '') IS NOT NULL THEN
      SELECT * INTO v_pr_item
      FROM public.purchase_request_items
      WHERE id = (v_item ->> 'pr_item_id')::uuid
      FOR UPDATE;

      IF v_pr_item.id IS NULL THEN
        RAISE EXCEPTION 'Baris PR referensi tidak ditemukan.';
      END IF;
      IF v_pr_item.batal OR v_pr_item.status IN ('Menunggu acc', 'Dibatalkan') THEN
        RAISE EXCEPTION 'Baris PR % belum di-ACC atau sudah dibatalkan.', v_pr_item.pr_line_code;
      END IF;

      -- KUNCI SERVER-SIDE: identitas barang yang ditarik dari PR wajib mengikuti PR
      v_locked_part_id := v_pr_item.sparepart_id;
      v_locked_id_item := COALESCE(v_pr_item.id_item, '');
      v_locked_part_code := COALESCE(v_pr_item.part_code, '');
      v_locked_nama := v_pr_item.nama_barang;
      v_locked_jenis := v_pr_item.jenis;

      -- Resolusi satuan PO (boleh memilih satuan terdaftar pada SKU, default satuan PR)
      IF v_locked_part_id IS NOT NULL THEN
        SELECT * INTO v_uom_res
        FROM public.fn_resolve_sparepart_uom_factor(
          v_locked_part_id,
          NULLIF(trim(COALESCE(v_item ->> 'uom_id', '')), '')::uuid,
          COALESCE(NULLIF(trim(COALESCE(v_item ->> 'satuan', '')), ''), v_pr_item.satuan)
        );
        v_locked_uom_id := v_uom_res.uom_id;
        v_locked_satuan := v_uom_res.kode_satuan;
        v_locked_factor := v_uom_res.conversion_factor;
      ELSE
        v_locked_satuan := COALESCE(NULLIF(trim(v_pr_item.satuan), ''), 'pcs');
        v_locked_uom_id := v_pr_item.uom_id;
        v_locked_factor := COALESCE(NULLIF(v_pr_item.conversion_factor, 0), 1);
      END IF;

      v_qty_base := ROUND(v_qty * v_locked_factor, 4);
      v_pr_factor := COALESCE(NULLIF(v_pr_item.conversion_factor, 0), 1);
      v_qty_pr_equiv := ROUND(v_qty_base / v_pr_factor, 4);

      IF (v_pr_item.qty_po + v_qty_pr_equiv) > (v_pr_item.qty + 0.0005) THEN
        RAISE EXCEPTION 'Qty PO (% % = % %) melebihi sisa qty PR % (sisa belum PO: % %).',
          v_qty, v_locked_satuan, v_qty_pr_equiv, v_pr_item.satuan,
          v_pr_item.pr_line_code, ROUND(v_pr_item.qty - v_pr_item.qty_po, 4), v_pr_item.satuan;
      END IF;

      SELECT * INTO v_pr_hdr FROM public.purchase_requests WHERE id = v_pr_item.pr_id;
      v_durasi_pr_po := GREATEST(0, (v_tgl_po - COALESCE(v_pr_hdr.tgl_pr_acc, v_pr_hdr.tgl_pengajuan)));

      IF v_primary_pr_id IS NULL THEN
        v_primary_pr_id := v_pr_item.pr_id;
      END IF;

      UPDATE public.purchase_request_items
      SET
        qty_po = LEAST(qty, ROUND(qty_po + v_qty_pr_equiv, 4)),
        status = CASE WHEN (qty_po + v_qty_pr_equiv) >= (qty - 0.0005) THEN 'Selesai PO' ELSE 'Sebagian PO' END,
        updated_at = now()
      WHERE id = v_pr_item.id;

      IF NOT (v_pr_item.pr_id = ANY(v_pr_ids)) THEN
        v_pr_ids := array_append(v_pr_ids, v_pr_item.pr_id);
      END IF;
    ELSE
      v_locked_part_id := NULLIF(trim(COALESCE(v_item ->> 'sparepart_id', '')), '')::uuid;
      IF v_locked_part_id IS NOT NULL THEN
        SELECT id, id_item, part_code, part_name, jenis, unit, base_uom_id
        INTO v_part
        FROM public.master_spareparts
        WHERE id = v_locked_part_id;
      END IF;
      v_locked_id_item := COALESCE(v_part.id_item, '');
      v_locked_part_code := COALESCE(v_part.part_code, trim(COALESCE(v_item ->> 'part_code', '')));
      v_locked_nama := COALESCE(NULLIF(trim(COALESCE(v_item ->> 'nama_barang', '')), ''), v_part.part_name, 'Item PO');
      v_locked_jenis := COALESCE(NULLIF(trim(COALESCE(v_item ->> 'jenis', '')), ''), v_part.jenis, 'Sparepart');
      IF v_locked_jenis NOT IN ('Sparepart', 'Consumable', 'Tool', 'Jasa', 'Project') THEN
        v_locked_jenis := 'Sparepart';
      END IF;

      IF v_part.id IS NOT NULL THEN
        SELECT * INTO v_uom_res
        FROM public.fn_resolve_sparepart_uom_factor(
          v_part.id,
          NULLIF(trim(COALESCE(v_item ->> 'uom_id', '')), '')::uuid,
          NULLIF(trim(COALESCE(v_item ->> 'satuan', '')), '')
        );
        v_locked_uom_id := v_uom_res.uom_id;
        v_locked_satuan := v_uom_res.kode_satuan;
        v_locked_factor := v_uom_res.conversion_factor;
      ELSE
        v_locked_satuan := COALESCE(NULLIF(trim(COALESCE(v_item ->> 'satuan', '')), ''), 'pcs');
        v_locked_uom_id := NULLIF(trim(COALESCE(v_item ->> 'uom_id', '')), '')::uuid;
        v_locked_factor := 1;
      END IF;

      v_qty_base := ROUND(v_qty * v_locked_factor, 4);
    END IF;

    v_line_sub := GREATEST(0, ROUND((v_qty * v_harga) - v_diskon, 2));
    v_line_ppn := CASE
      WHEN COALESCE(p_ppn_enabled, true) THEN ROUND(v_line_sub * (GREATEST(0, LEAST(100, COALESCE(p_ppn_pct, 11))) / 100.0), 2)
      ELSE 0
    END;
    v_line_tot := ROUND(v_line_sub + v_line_ppn, 2);

    v_sum_sub := v_sum_sub + v_line_sub;
    v_sum_ppn := v_sum_ppn + v_line_ppn;
    v_sum_tot := v_sum_tot + v_line_tot;

    v_next_pol := v_next_pol + 1;
    v_pol_code := 'POL-' || lpad(v_next_pol::text, 6, '0');

    INSERT INTO public.purchase_order_items (
      po_id, po_line_code, pr_item_id, nomor_pr, sparepart_id, id_item, part_code,
      nama_barang, jenis, satuan, uom_id, conversion_factor, qty_base,
      qty, harga_satuan, diskon, ppn_enabled, ppn_pct, subtotal, nilai_ppn, total,
      lacak_terima, qty_diterima, sisa_qty, status_terima, durasi_pr_ke_po
    ) VALUES (
      v_po_id, v_pol_code, v_pr_item.id,
      COALESCE(NULLIF(v_pr_hdr.nomor_pr, ''), v_pr_hdr.req_code, trim(COALESCE(v_item ->> 'nomor_pr', ''))),
      v_locked_part_id, v_locked_id_item, v_locked_part_code,
      v_locked_nama, v_locked_jenis, v_locked_satuan, v_locked_uom_id, v_locked_factor, v_qty_base,
      v_qty, v_harga, v_diskon,
      COALESCE(p_ppn_enabled, true), GREATEST(0, LEAST(100, COALESCE(p_ppn_pct, 11))),
      v_line_sub, v_line_ppn, v_line_tot,
      COALESCE((v_item ->> 'lacak_terima')::boolean, true),
      0, v_qty, 'Belum diterima', v_durasi_pr_po
    );

    -- Update harga PO terakhir di Master Sparepart dalam HARGA PER SATUAN DASAR
    IF v_locked_part_id IS NOT NULL AND v_harga > 0 AND v_qty_base > 0 THEN
      UPDATE public.master_spareparts
      SET
        harga_po_terakhir = ROUND(v_line_tot / v_qty_base, 4),
        harga_valid = CASE WHEN COALESCE(unit_price, 0) > 0 THEN unit_price ELSE ROUND(v_line_tot / v_qty_base, 4) END,
        updated_at = now()
      WHERE id = v_locked_part_id;
    END IF;
  END LOOP;

  UPDATE public.purchase_orders
  SET
    pr_id = v_primary_pr_id,
    subtotal = v_sum_sub,
    nilai_ppn = v_sum_ppn,
    total = v_sum_tot,
    updated_at = now()
  WHERE id = v_po_id;

  FOREACH v_pr_loop IN ARRAY v_pr_ids
  LOOP
    SELECT
      bool_and(qty_po >= (qty - 0.0005) OR batal = true),
      bool_or(qty_po > 0)
    INTO v_pr_all_done, v_pr_any_po
    FROM public.purchase_request_items
    WHERE pr_id = v_pr_loop;

    UPDATE public.purchase_requests
    SET
      status = CASE
        WHEN v_pr_all_done THEN 'Selesai PO'
        WHEN v_pr_any_po THEN 'Sebagian PO'
        ELSE 'Menunggu PO'
      END,
      updated_at = now()
    WHERE id = v_pr_loop;
  END LOOP;

  INSERT INTO public.notifications (
    target_audience, judul, pesan, tautan_modul, ref_id, tipe, created_by
  ) VALUES (
    '["super_admin","admin","admin_wh"]'::jsonb,
    format('PO Baru %s (%s)', v_no_po, v_vendor_name),
    format('Total Rp %s • Dibuat oleh %s.', to_char(v_sum_tot, 'FM999,999,999,990'), v_user_name),
    'gdk_purchasing', v_no_po, 'info', v_user_id
  );

  RETURN jsonb_build_object('id', v_po_id, 'pr_id', v_primary_pr_id, 'nomor_po', v_no_po, 'total', v_sum_tot);
END;
$$;

-- 9C. `rpc_gudang_receive_ro`: Konversi `qty_diterima * conversion_factor` ke Satuan Dasar sebelum menambah stok!
CREATE OR REPLACE FUNCTION public.rpc_gudang_receive_ro(
  p_po_id uuid,
  p_nomor_ro text DEFAULT '',
  p_tgl_ro date DEFAULT NULL,
  p_keterangan text DEFAULT '',
  p_items jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_user_name text;
  v_po record;
  v_tgl_ro date := COALESCE(p_tgl_ro, (now() AT TIME ZONE 'Asia/Jakarta')::date);
  v_ym text := to_char(v_tgl_ro, 'YYYY/MM');
  v_next_ro integer;
  v_nomor_ro text := trim(COALESCE(p_nomor_ro, ''));
  v_ro_id uuid;
  v_next_rol integer;
  v_rol_code text;
  v_item jsonb;
  v_poi record;
  v_part record;
  v_uom_res record;
  v_resolved_part_id uuid;
  v_qty numeric;
  v_ro_unit text;
  v_ro_uom_id uuid;
  v_ro_factor numeric;
  v_po_factor numeric;
  v_qty_base numeric;
  v_qty_po_equiv numeric;
  v_unit_eff_po numeric;
  v_unit_eff_ro numeric;
  v_unit_eff_base numeric;
  v_nilai_ro numeric;
  v_tx_id uuid;
  v_mutasi_code text;
  v_all_received boolean;
  v_any_received boolean;
  v_received_lines integer := 0;
  v_stock_updated_lines integer := 0;
  v_base_unit_label text;
BEGIN
  IF NOT public.is_gudang_approver() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin, Super Admin, atau Admin WH yang dapat memproses RO.';
  END IF;

  PERFORM public.fn_check_gudang_lock_date(v_tgl_ro);

  SELECT * INTO v_po FROM public.purchase_orders WHERE id = p_po_id FOR UPDATE;
  IF v_po.id IS NULL THEN
    RAISE EXCEPTION 'Purchase Order tidak ditemukan.';
  END IF;
  IF v_po.ditutup OR v_po.status = 'Ditutup' THEN
    RAISE EXCEPTION 'PO % sudah ditutup dan tidak dapat menerima barang lagi.', v_po.nomor_po;
  END IF;

  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Minimal 1 item penerimaan RO wajib diisi.';
  END IF;

  v_user_id := public.get_current_app_user_id();
  SELECT full_name INTO v_user_name FROM public.users WHERE id = v_user_id;
  v_user_name := COALESCE(v_user_name, 'Admin Gudang');

  IF v_nomor_ro = '' THEN
    PERFORM pg_advisory_xact_lock(hashtext('ro_doc_gen_' || v_ym));
    SELECT COALESCE(MAX((regexp_match(nomor_ro, '(\d+)$'))[1]::integer), 0) + 1
    INTO v_next_ro
    FROM public.receiving_orders
    WHERE nomor_ro ~ ('^RO-' || v_ym || '/\d+$');
    v_nomor_ro := format('RO-%s/%s', v_ym, lpad(v_next_ro::text, 4, '0'));
  END IF;

  INSERT INTO public.receiving_orders (
    nomor_ro, po_id, nomor_po, tgl_ro, keterangan, diterima_oleh, diterima_oleh_name
  ) VALUES (
    v_nomor_ro, v_po.id, v_po.nomor_po, v_tgl_ro, trim(COALESCE(p_keterangan, '')), v_user_id, v_user_name
  )
  RETURNING id INTO v_ro_id;

  PERFORM pg_advisory_xact_lock(hashtext('ro_line_code_gen'));
  SELECT COALESCE(MAX((regexp_match(ro_line_code, '(\d+)$'))[1]::integer), 0)
  INTO v_next_rol
  FROM public.receiving_order_items
  WHERE ro_line_code ~ '^ROL-\d+$';

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := COALESCE((v_item ->> 'qty_diterima')::numeric, 0);
    IF v_qty <= 0 THEN
      CONTINUE;
    END IF;

    SELECT * INTO v_poi
    FROM public.purchase_order_items
    WHERE id = (v_item ->> 'po_item_id')::uuid AND po_id = v_po.id
    FOR UPDATE;

    IF v_poi.id IS NULL THEN
      RAISE EXCEPTION 'Baris PO tidak ditemukan untuk PO %.', v_po.nomor_po;
    END IF;
    IF v_poi.ditutup THEN
      RAISE EXCEPTION 'Baris PO % sudah ditutup.', v_poi.po_line_code;
    END IF;

    v_resolved_part_id := v_poi.sparepart_id;
    IF v_resolved_part_id IS NULL AND trim(COALESCE(v_poi.part_code, '')) <> '' THEN
      SELECT id INTO v_resolved_part_id
      FROM public.master_spareparts
      WHERE upper(trim(part_code)) = upper(trim(v_poi.part_code))
      LIMIT 1;
    END IF;

    v_po_factor := COALESCE(NULLIF(v_poi.conversion_factor, 0), 1);

    IF v_resolved_part_id IS NOT NULL THEN
      SELECT * INTO v_uom_res
      FROM public.fn_resolve_sparepart_uom_factor(
        v_resolved_part_id,
        NULLIF(trim(COALESCE(v_item ->> 'uom_id', '')), '')::uuid,
        COALESCE(NULLIF(trim(COALESCE(v_item ->> 'satuan', '')), ''), v_poi.satuan)
      );
      v_ro_uom_id := v_uom_res.uom_id;
      v_ro_unit := v_uom_res.kode_satuan;
      v_ro_factor := v_uom_res.conversion_factor;
      v_base_unit_label := v_uom_res.base_kode_satuan;
    ELSE
      v_ro_uom_id := v_poi.uom_id;
      v_ro_unit := COALESCE(NULLIF(trim(COALESCE(v_item ->> 'satuan', '')), ''), v_poi.satuan, 'pcs');
      v_ro_factor := v_po_factor;
      v_base_unit_label := v_ro_unit;
    END IF;

    v_qty_base := ROUND(v_qty * v_ro_factor, 4);
    v_qty_po_equiv := ROUND(v_qty_base / v_po_factor, 4);

    IF v_qty_po_equiv > (v_poi.sisa_qty + 0.0005) THEN
      RAISE EXCEPTION 'Qty terima (% % = % %) melebihi sisa qty pada baris PO % (sisa: % %).',
        v_qty, v_ro_unit, v_qty_po_equiv, v_poi.satuan, v_poi.po_line_code, v_poi.sisa_qty, v_poi.satuan;
    END IF;

    v_unit_eff_po := CASE
      WHEN v_poi.qty > 0 AND v_poi.total > 0 THEN ROUND(v_poi.total / v_poi.qty, 4)
      ELSE v_poi.harga_satuan
    END;
    v_nilai_ro := ROUND(v_qty_po_equiv * v_unit_eff_po, 2);
    v_unit_eff_ro := CASE WHEN v_qty > 0 THEN ROUND(v_nilai_ro / v_qty, 4) ELSE v_unit_eff_po END;
    v_unit_eff_base := CASE WHEN v_qty_base > 0 THEN ROUND(v_nilai_ro / v_qty_base, 4) ELSE 0 END;

    v_tx_id := NULL;
    IF v_resolved_part_id IS NOT NULL THEN
      SELECT id, part_code, part_name, unit, COALESCE(lacak_stok, true) AS lacak_stok
      INTO v_part
      FROM public.master_spareparts
      WHERE id = v_resolved_part_id
      FOR UPDATE;

      IF v_part.id IS NOT NULL AND v_part.lacak_stok THEN
        UPDATE public.master_spareparts
        SET
          current_stock = ROUND(COALESCE(current_stock, 0) + v_qty_base, 4),
          harga_po_terakhir = CASE WHEN v_unit_eff_base > 0 THEN v_unit_eff_base ELSE harga_po_terakhir END,
          harga_valid = CASE
            WHEN COALESCE(unit_price, 0) > 0 THEN unit_price
            WHEN v_unit_eff_base > 0 THEN v_unit_eff_base
            ELSE harga_valid
          END,
          tgl_update_stok = now(),
          updated_at = now()
        WHERE id = v_part.id;

        v_mutasi_code := public.fn_next_mov_code();
        INSERT INTO public.sparepart_transactions (
          id_mutasi, tanggal_transaksi, sparepart_id, tx_type,
          qty, masuk, keluar,
          uom_id, input_unit, input_qty, conversion_factor,
          doc_no, ref_id, area_mesin, oleh_penerima, notes, created_by
        ) VALUES (
          v_mutasi_code, v_tgl_ro, v_part.id, 'MASUK_RO',
          v_qty_base, v_qty_base, 0,
          v_ro_uom_id, v_ro_unit, v_qty, v_ro_factor,
          v_nomor_ro, v_poi.po_line_code, v_po.penyedia, v_user_name,
          format('Masuk RO %s (PO %s) • +%s %s%s',
            v_nomor_ro, v_po.nomor_po, v_qty, v_ro_unit,
            CASE WHEN v_ro_factor <> 1 THEN format(' (= +%s %s)', v_qty_base, v_base_unit_label) ELSE '' END
          ),
          v_user_id
        )
        RETURNING id INTO v_tx_id;

        v_stock_updated_lines := v_stock_updated_lines + 1;
      END IF;
    END IF;

    v_next_rol := v_next_rol + 1;
    v_rol_code := 'ROL-' || lpad(v_next_rol::text, 6, '0');

    INSERT INTO public.receiving_order_items (
      ro_id, ro_line_code, po_item_id, sparepart_id, id_item, part_code,
      nama_barang, jenis, satuan, uom_id, conversion_factor, qty_base,
      qty_diterima, harga_satuan_efektif, nilai_ro, keterangan, tx_id
    ) VALUES (
      v_ro_id, v_rol_code, v_poi.id, v_resolved_part_id, v_poi.id_item, v_poi.part_code,
      v_poi.nama_barang, v_poi.jenis, v_ro_unit, v_ro_uom_id, v_ro_factor, v_qty_base,
      v_qty, v_unit_eff_ro, v_nilai_ro,
      trim(COALESCE(v_item ->> 'keterangan', p_keterangan, '')), v_tx_id
    );

    UPDATE public.purchase_order_items
    SET
      sparepart_id = COALESCE(sparepart_id, v_resolved_part_id),
      qty_diterima = LEAST(qty, ROUND(qty_diterima + v_qty_po_equiv, 4)),
      sisa_qty = GREATEST(0, ROUND(qty - (qty_diterima + v_qty_po_equiv), 4)),
      status_terima = CASE
        WHEN (qty_diterima + v_qty_po_equiv) >= (qty - 0.0005) THEN 'Diterima'
        ELSE 'Sebagian'
      END,
      durasi_po_ke_ro = GREATEST(0, (v_tgl_ro - v_po.tgl_po)),
      updated_at = now()
    WHERE id = v_poi.id;

    v_received_lines := v_received_lines + 1;
  END LOOP;

  IF v_received_lines = 0 THEN
    RAISE EXCEPTION 'Tidak ada baris RO dengan qty > 0 yang diproses.';
  END IF;

  SELECT
    bool_and(status_terima IN ('Diterima', 'Ditutup')),
    bool_or(qty_diterima > 0)
  INTO v_all_received, v_any_received
  FROM public.purchase_order_items
  WHERE po_id = v_po.id;

  UPDATE public.purchase_orders
  SET
    status = CASE
      WHEN v_all_received THEN 'Diterima'
      WHEN v_any_received THEN 'Sebagian'
      ELSE 'Belum diterima'
    END,
    updated_at = now()
  WHERE id = v_po.id;

  INSERT INTO public.notifications (
    target_audience, judul, pesan, tautan_modul, ref_id, tipe, created_by
  ) VALUES (
    '["super_admin","admin","admin_wh","teknisi"]'::jsonb,
    format('Penerimaan RO %s (PO %s)', v_nomor_ro, v_po.nomor_po),
    format('%s baris diterima (%s stok master bertambah otomatis) dari %s.', v_received_lines, v_stock_updated_lines, v_po.penyedia),
    'gdk_purchasing', v_nomor_ro, 'sukses', v_user_id
  );

  RETURN jsonb_build_object(
    'id', v_ro_id,
    'nomor_ro', v_nomor_ro,
    'received_lines', v_received_lines,
    'stock_updated_lines', v_stock_updated_lines
  );
END;
$$;

-- 9D. `rpc_gudang_correct_ro`: Perhitungkan `conversion_factor` ke Satuan Dasar saat koreksi RO
CREATE OR REPLACE FUNCTION public.rpc_gudang_correct_ro(
  p_ro_item_id uuid,
  p_new_qty numeric,
  p_alasan text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_user_name text;
  v_roi record;
  v_ro record;
  v_poi record;
  v_ro_factor numeric;
  v_po_factor numeric;
  v_delta numeric;
  v_delta_base numeric;
  v_delta_po_equiv numeric;
  v_new_poi_received numeric;
  v_alasan text := trim(COALESCE(p_alasan, ''));
  v_mutasi_code text;
  v_all_received boolean;
  v_any_received boolean;
BEGIN
  IF NOT public.is_gudang_approver() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin, Super Admin, atau Admin WH yang dapat mengoreksi RO.';
  END IF;

  IF p_new_qty IS NULL OR p_new_qty < 0 THEN
    RAISE EXCEPTION 'Qty koreksi RO tidak boleh negatif.';
  END IF;

  IF length(v_alasan) < 3 THEN
    RAISE EXCEPTION 'Alasan koreksi RO wajib diisi (minimal 3 karakter).';
  END IF;

  SELECT * INTO v_roi FROM public.receiving_order_items WHERE id = p_ro_item_id FOR UPDATE;
  IF v_roi.id IS NULL THEN
    RAISE EXCEPTION 'Baris RO tidak ditemukan.';
  END IF;

  SELECT * INTO v_ro FROM public.receiving_orders WHERE id = v_roi.ro_id;
  PERFORM public.fn_check_gudang_lock_date(v_ro.tgl_ro);

  SELECT * INTO v_poi FROM public.purchase_order_items WHERE id = v_roi.po_item_id FOR UPDATE;
  v_ro_factor := COALESCE(NULLIF(v_roi.conversion_factor, 0), 1);
  v_po_factor := COALESCE(NULLIF(v_poi.conversion_factor, 0), 1);

  v_delta := p_new_qty - v_roi.qty_diterima;
  v_delta_base := ROUND(v_delta * v_ro_factor, 4);
  v_delta_po_equiv := ROUND(v_delta_base / v_po_factor, 4);
  v_new_poi_received := ROUND(v_poi.qty_diterima + v_delta_po_equiv, 4);

  IF v_new_poi_received < -0.0005 OR v_new_poi_received > (v_poi.qty + 0.0005) THEN
    RAISE EXCEPTION 'Qty koreksi menyebabkan total diterima PO (%) di luar rentang 0..%.',
      v_new_poi_received, v_poi.qty;
  END IF;
  v_new_poi_received := GREATEST(0, LEAST(v_poi.qty, v_new_poi_received));

  v_user_id := public.get_current_app_user_id();
  SELECT full_name INTO v_user_name FROM public.users WHERE id = v_user_id;
  v_user_name := COALESCE(v_user_name, 'Admin Gudang');

  IF v_delta_base <> 0 AND v_roi.tx_id IS NOT NULL AND v_roi.sparepart_id IS NOT NULL THEN
    DECLARE
      v_part_stock record;
      v_allow_minus_raw text;
      v_allow_minus boolean := false;
    BEGIN
      SELECT current_stock, COALESCE(stok_reservasi, 0) AS stok_reservasi, part_code
      INTO v_part_stock
      FROM public.master_spareparts
      WHERE id = v_roi.sparepart_id
      FOR UPDATE;

      IF v_delta_base < 0 THEN
        SELECT value #>> '{}' INTO v_allow_minus_raw
        FROM public.app_settings
        WHERE key = 'GDK_IZINKAN_MINUS'
        LIMIT 1;
        v_allow_minus := lower(COALESCE(v_allow_minus_raw, 'tidak')) IN ('ya', 'true', '1');

        IF NOT v_allow_minus AND (COALESCE(v_part_stock.current_stock, 0) + v_delta_base - v_part_stock.stok_reservasi) < 0 THEN
          RAISE EXCEPTION 'Koreksi turun RO ditolak: stok tersedia % tidak mencukupi untuk dikurangi sebesar % (satuan dasar).',
            v_part_stock.part_code, ABS(v_delta_base);
        END IF;
      END IF;
    END;

    UPDATE public.master_spareparts
    SET
      current_stock = ROUND(COALESCE(current_stock, 0) + v_delta_base, 4),
      tgl_update_stok = now(),
      updated_at = now()
    WHERE id = v_roi.sparepart_id;

    v_mutasi_code := public.fn_next_mov_code();
    INSERT INTO public.sparepart_transactions (
      id_mutasi, tanggal_transaksi, sparepart_id, tx_type,
      qty, masuk, keluar, uom_id, input_unit, input_qty, conversion_factor,
      doc_no, ref_id, oleh_penerima, notes, created_by
    ) VALUES (
      v_mutasi_code, (now() AT TIME ZONE 'Asia/Jakarta')::date, v_roi.sparepart_id, 'ADJ',
      v_delta_base,
      CASE WHEN v_delta_base > 0 THEN v_delta_base ELSE 0 END,
      CASE WHEN v_delta_base < 0 THEN ABS(v_delta_base) ELSE 0 END,
      v_roi.uom_id, v_roi.satuan, v_delta, v_ro_factor,
      v_ro.nomor_ro, v_roi.ro_line_code, v_user_name,
      format('Koreksi RO %s (%s -> %s %s): %s', v_roi.ro_line_code, v_roi.qty_diterima, p_new_qty, v_roi.satuan, v_alasan),
      v_user_id
    );
  END IF;

  UPDATE public.receiving_order_items
  SET
    qty_diterima = p_new_qty,
    qty_base = ROUND(p_new_qty * v_ro_factor, 4),
    nilai_ro = ROUND(p_new_qty * harga_satuan_efektif, 2),
    is_corrected = true,
    corrected_reason = v_alasan,
    updated_at = now()
  WHERE id = v_roi.id;

  UPDATE public.purchase_order_items
  SET
    qty_diterima = v_new_poi_received,
    sisa_qty = GREATEST(0, ROUND(qty - v_new_poi_received, 4)),
    status_terima = CASE
      WHEN ditutup THEN 'Ditutup'
      WHEN v_new_poi_received >= (qty - 0.0005) THEN 'Diterima'
      WHEN v_new_poi_received > 0 THEN 'Sebagian'
      ELSE 'Belum diterima'
    END,
    updated_at = now()
  WHERE id = v_poi.id;

  SELECT
    bool_and(status_terima IN ('Diterima', 'Ditutup')),
    bool_or(qty_diterima > 0)
  INTO v_all_received, v_any_received
  FROM public.purchase_order_items
  WHERE po_id = v_poi.po_id;

  UPDATE public.purchase_orders
  SET
    status = CASE
      WHEN ditutup THEN 'Ditutup'
      WHEN v_all_received THEN 'Diterima'
      WHEN v_any_received THEN 'Sebagian'
      ELSE 'Belum diterima'
    END,
    updated_at = now()
  WHERE id = v_poi.po_id;

  RETURN jsonb_build_object('id', v_roi.id, 'new_qty', p_new_qty, 'delta', v_delta, 'delta_base', v_delta_base);
END;
$$;

-- ----------------------------------------------------------------------------
-- 10. Perbarui RPC Permintaan Barang (`create` & `handover`) agar sadar Multi-Satuan
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_gudang_create_material_request(
  p_tanggal date DEFAULT NULL,
  p_area_departemen text DEFAULT 'Maintenance',
  p_prioritas text DEFAULT 'Normal',
  p_technician_id uuid DEFAULT NULL,
  p_nama_teknisi text DEFAULT '',
  p_no_wo_mesin text DEFAULT '',
  p_asset_id uuid DEFAULT NULL,
  p_keterangan_tujuan text DEFAULT '',
  p_divisi_pengambil text DEFAULT 'Maintenance',
  p_shift integer DEFAULT 1,
  p_ttd_pemohon_path text DEFAULT '',
  p_ttd_pemohon_url text DEFAULT '',
  p_items jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_user_name text;
  v_tgl date := COALESCE(p_tanggal, (now() AT TIME ZONE 'Asia/Jakarta')::date);
  v_next_rqh integer;
  v_req_code text;
  v_no_req text;
  v_req_id uuid;
  v_next_rql integer;
  v_rql_code text;
  v_item jsonb;
  v_part record;
  v_uom_res record;
  v_qty numeric;
  v_baru boolean;
  v_nama text;
  v_satuan text;
  v_uom_id uuid;
  v_factor numeric;
  v_count integer := 0;
  v_tech_id uuid := NULL;
  v_tech_name text := trim(COALESCE(p_nama_teknisi, ''));
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak: role Anda tidak diizinkan mengajukan Permintaan Barang.';
  END IF;

  PERFORM public.fn_check_gudang_lock_date(v_tgl);

  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Minimal 1 barang wajib diisi pada Permintaan Barang.';
  END IF;

  v_user_id := public.get_current_app_user_id();
  SELECT full_name INTO v_user_name FROM public.users WHERE id = v_user_id;
  v_user_name := COALESCE(v_user_name, 'Petugas MTC');

  IF p_technician_id IS NOT NULL THEN
    SELECT id, COALESCE(NULLIF(v_tech_name, ''), full_name)
    INTO v_tech_id, v_tech_name
    FROM public.users
    WHERE id = p_technician_id AND is_active = true AND role NOT IN ('super_admin', 'viewer')
    LIMIT 1;
  END IF;
  IF v_tech_name = '' THEN
    v_tech_name := v_user_name;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('rqh_code_gen'));
  SELECT COALESCE(MAX((regexp_match(req_code, '(\d+)$'))[1]::integer), 0) + 1
  INTO v_next_rqh
  FROM public.material_requests
  WHERE req_code ~ '^RQH-\d+$';

  v_req_code := 'RQH-' || lpad(v_next_rqh::text, 6, '0');
  v_no_req := 'MTC-REQ-' || lpad(v_next_rqh::text, 4, '0');

  INSERT INTO public.material_requests (
    req_code, nomor_permintaan, tanggal, area_departemen, prioritas,
    technician_id, nama_teknisi, akun_pemohon, akun_pemohon_name,
    no_wo_mesin, asset_id, keterangan_tujuan, divisi_pengambil, shift,
    status, ttd_pemohon_path, ttd_pemohon_url, riwayat
  ) VALUES (
    v_req_code, v_no_req, v_tgl,
    COALESCE(NULLIF(trim(p_area_departemen), ''), 'Maintenance'),
    CASE WHEN p_prioritas IN ('Low', 'Normal', 'High', 'Urgent') THEN p_prioritas ELSE 'Normal' END,
    v_tech_id, v_tech_name, v_user_id, v_user_name,
    trim(COALESCE(p_no_wo_mesin, '')), p_asset_id,
    trim(COALESCE(p_keterangan_tujuan, '')),
    COALESCE(NULLIF(trim(p_divisi_pengambil), ''), 'Maintenance'),
    LEAST(3, GREATEST(1, COALESCE(p_shift, 1))),
    'Diajukan', trim(COALESCE(p_ttd_pemohon_path, '')), trim(COALESCE(p_ttd_pemohon_url, '')),
    jsonb_build_array(jsonb_build_object('waktu', now(), 'aksi', 'Diajukan', 'oleh', v_user_name, 'catatan', trim(COALESCE(p_keterangan_tujuan, ''))))
  )
  RETURNING id INTO v_req_id;

  PERFORM pg_advisory_xact_lock(hashtext('rql_code_gen'));
  SELECT COALESCE(MAX((regexp_match(req_line_code, '(\d+)$'))[1]::integer), 0)
  INTO v_next_rql
  FROM public.material_request_items
  WHERE req_line_code ~ '^RQL-\d+$';

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := COALESCE((v_item ->> 'qty')::numeric, 0);
    IF v_qty <= 0 THEN
      RAISE EXCEPTION 'Qty setiap baris permintaan harus lebih dari 0.';
    END IF;

    v_baru := COALESCE((v_item ->> 'barang_baru')::boolean, false);
    v_part := NULL;
    v_uom_id := NULL;
    v_factor := 1;

    IF NOT v_baru AND NULLIF(trim(COALESCE(v_item ->> 'sparepart_id', '')), '') IS NOT NULL THEN
      SELECT id, id_item, part_code, part_name, unit, base_uom_id
      INTO v_part
      FROM public.master_spareparts
      WHERE id = (v_item ->> 'sparepart_id')::uuid;
    END IF;

    IF v_part.id IS NULL THEN
      v_baru := true;
    END IF;

    v_nama := COALESCE(NULLIF(trim(COALESCE(v_item ->> 'nama_barang', '')), ''), v_part.part_name);
    IF v_nama IS NULL OR v_nama = '' THEN
      RAISE EXCEPTION 'Nama barang pada baris permintaan wajib diisi.';
    END IF;

    IF v_part.id IS NOT NULL THEN
      SELECT * INTO v_uom_res
      FROM public.fn_resolve_sparepart_uom_factor(
        v_part.id,
        NULLIF(trim(COALESCE(v_item ->> 'uom_id', '')), '')::uuid,
        NULLIF(trim(COALESCE(v_item ->> 'satuan', '')), '')
      );
      v_uom_id := v_uom_res.uom_id;
      v_satuan := v_uom_res.kode_satuan;
      v_factor := v_uom_res.conversion_factor;
    ELSE
      v_satuan := COALESCE(NULLIF(trim(COALESCE(v_item ->> 'satuan', '')), ''), 'pcs');
      v_uom_id := NULLIF(trim(COALESCE(v_item ->> 'uom_id', '')), '')::uuid;
      v_factor := 1;
    END IF;

    v_next_rql := v_next_rql + 1;
    v_rql_code := 'RQL-' || lpad(v_next_rql::text, 6, '0');

    INSERT INTO public.material_request_items (
      request_id, req_line_code, sparepart_id, id_item, part_code,
      nama_barang, satuan, uom_id, conversion_factor, qty_base,
      qty, keterangan, barang_baru, status_dit_rit
    ) VALUES (
      v_req_id, v_rql_code, v_part.id,
      COALESCE(v_part.id_item, ''), COALESCE(v_part.part_code, ''),
      v_nama, v_satuan, v_uom_id, v_factor, ROUND(v_qty * v_factor, 4),
      v_qty, trim(COALESCE(v_item ->> 'keterangan', '')), v_baru,
      CASE WHEN v_baru THEN 'Menunggu PR' ELSE 'Belum DIT' END
    );

    v_count := v_count + 1;
  END LOOP;

  INSERT INTO public.notifications (
    target_audience, judul, pesan, tautan_modul, ref_id, tipe, created_by
  ) VALUES (
    '["super_admin","admin","admin_wh"]'::jsonb,
    format('Permintaan Barang %s (%s)', v_no_req, p_prioritas),
    format('Diajukan oleh %s (%s baris barang).', v_tech_name, v_count),
    'gdk_request', v_no_req,
    CASE WHEN p_prioritas = 'Urgent' THEN 'waspada' ELSE 'info' END,
    v_user_id
  );

  RETURN jsonb_build_object('id', v_req_id, 'req_code', v_req_code, 'nomor_permintaan', v_no_req);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_gudang_handover_request(
  p_request_id uuid,
  p_ttd_penyerahan_path text DEFAULT '',
  p_ttd_penyerahan_url text DEFAULT '',
  p_catatan text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_user_name text;
  v_req record;
  v_item record;
  v_tx_id uuid;
  v_deducted_count integer := 0;
  v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  IF NOT public.is_gudang_approver() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin, Super Admin, atau Admin WH yang dapat menyerahkan barang.';
  END IF;

  PERFORM public.fn_check_gudang_lock_date(v_today);

  IF trim(COALESCE(p_ttd_penyerahan_path, '')) = '' AND trim(COALESCE(p_ttd_penyerahan_url, '')) = '' THEN
    RAISE EXCEPTION 'Tanda tangan digital penyerahan wajib diisi.';
  END IF;

  SELECT * INTO v_req FROM public.material_requests WHERE id = p_request_id FOR UPDATE;
  IF v_req.id IS NULL THEN
    RAISE EXCEPTION 'Permintaan Barang tidak ditemukan.';
  END IF;
  IF v_req.status <> 'Disetujui' THEN
    RAISE EXCEPTION 'Permintaan % berstatus % (hanya status Disetujui yang dapat diserahkan).',
      v_req.nomor_permintaan, v_req.status;
  END IF;

  v_user_id := public.get_current_app_user_id();
  SELECT full_name INTO v_user_name FROM public.users WHERE id = v_user_id;
  v_user_name := COALESCE(v_user_name, 'Admin Gudang');

  FOR v_item IN
    SELECT *
    FROM public.material_request_items
    WHERE request_id = p_request_id
    ORDER BY sparepart_id NULLS LAST, id
  LOOP
    IF v_item.barang_baru = false AND v_item.sparepart_id IS NOT NULL THEN
      v_tx_id := public.fn_deduct_sparepart_stock(
        p_sparepart_id := v_item.sparepart_id,
        p_qty := v_item.qty,
        p_work_order_id := NULL,
        p_doc_no := v_req.nomor_permintaan,
        p_ref_id := v_item.req_line_code,
        p_area_mesin := COALESCE(NULLIF(v_req.no_wo_mesin, ''), v_req.area_departemen),
        p_oleh := v_req.nama_teknisi,
        p_notes := format('Serah terima %s (%s)', v_req.nomor_permintaan, COALESCE(NULLIF(trim(p_catatan), ''), v_req.keterangan_tujuan)),
        p_user_id := v_user_id,
        p_satuan := v_item.satuan,
        p_uom_id := v_item.uom_id
      );

      UPDATE public.sparepart_transactions
      SET
        tx_type = 'KELUAR',
        nomor_dit = v_item.nomor_dit,
        tgl_dit = v_item.tgl_dit,
        nomor_rit = v_item.nomor_rit,
        tgl_rit = v_item.tgl_rit,
        dit_oleh = v_item.dit_oleh,
        rit_oleh = v_item.rit_oleh
      WHERE id = v_tx_id;

      UPDATE public.material_request_items
      SET tx_id = v_tx_id, updated_at = now()
      WHERE id = v_item.id;

      v_deducted_count := v_deducted_count + 1;
    END IF;
  END LOOP;

  UPDATE public.material_requests
  SET
    status = 'Diserahkan',
    diserahkan_oleh = v_user_id,
    diserahkan_oleh_name = v_user_name,
    tgl_diserahkan = now(),
    ttd_penyerahan_path = trim(COALESCE(p_ttd_penyerahan_path, '')),
    ttd_penyerahan_url = trim(COALESCE(p_ttd_penyerahan_url, '')),
    riwayat = riwayat || jsonb_build_array(
      jsonb_build_object('waktu', now(), 'aksi', 'Diserahkan', 'oleh', v_user_name, 'catatan', trim(COALESCE(p_catatan, '')))
    ),
    updated_at = now()
  WHERE id = p_request_id;

  IF trim(COALESCE(p_ttd_penyerahan_path, '')) <> '' THEN
    INSERT INTO public.digital_signatures (
      modul, ref_code, ref_uuid, jenis, signer_name, signer_user_id, storage_path
    ) VALUES (
      'GUDANGKU_REQ', v_req.nomor_permintaan, p_request_id, 'Penyerahan', v_user_name, v_user_id, trim(p_ttd_penyerahan_path)
    );
  END IF;

  INSERT INTO public.notifications (
    target_audience, judul, pesan, tautan_modul, ref_id, tipe, created_by
  ) VALUES (
    '["super_admin","admin","admin_wh","teknisi"]'::jsonb,
    format('Barang Diserahkan • %s', v_req.nomor_permintaan),
    format('Diserahkan kepada %s oleh %s (%s item dipotong dari stok).', v_req.nama_teknisi, v_user_name, v_deducted_count),
    'gdk_request', v_req.nomor_permintaan, 'sukses', v_user_id
  );

  RETURN jsonb_build_object('id', p_request_id, 'status', 'Diserahkan', 'deducted_items', v_deducted_count);
END;
$$;

-- ----------------------------------------------------------------------------
-- 11. Perbarui `rpc_complete_wo` & `rpc_submit_activity_fr43` & `rpc_create_activity_with_parts`
--     agar mengonversi qty input menggunakan `conversion_factor` SKU ke Satuan Dasar
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_complete_wo(
  p_wo_id uuid,
  p_action_taken text,
  p_penyebab text DEFAULT '',
  p_detail_penyebab text DEFAULT '',
  p_rca text DEFAULT '',
  p_downtime_override integer DEFAULT NULL,
  p_foto_before_path text DEFAULT '',
  p_foto_before_url text DEFAULT '',
  p_foto_after_path text DEFAULT '',
  p_foto_after_url text DEFAULT '',
  p_parts jsonb DEFAULT '[]'::jsonb,
  p_signatures jsonb DEFAULT '[]'::jsonb,
  p_qc_status text DEFAULT 'Pending',
  p_qc_name text DEFAULT '',
  p_user_status text DEFAULT 'Pending',
  p_user_name text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor record;
  v_wo record;
  v_now timestamptz := now();
  v_add_kerja integer := 0;
  v_add_tunggu integer := 0;
  v_final_kerja integer;
  v_final_tunggu integer;
  v_part_elem jsonb;
  v_sp record;
  v_uom_res record;
  v_qty numeric;
  v_qty_base numeric;
  v_tx_id uuid;
  v_sig_elem jsonb;
  v_has_tek1 boolean := false;
  v_qc_done boolean := false;
  v_user_done boolean := false;
  v_next_status text;
  v_first_part_id uuid := NULL;
  v_first_part_qty numeric := 0;
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak untuk menyelesaikan WO.';
  END IF;

  IF length(trim(COALESCE(p_action_taken, ''))) < 3 THEN
    RAISE EXCEPTION 'Tindakan perbaikan wajib diisi minimal 3 karakter.';
  END IF;

  SELECT id, full_name INTO v_actor
  FROM public.users
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  IF v_actor.id IS NULL THEN
    SELECT id, full_name INTO v_actor
    FROM public.users
    WHERE id = public.get_current_app_user_id()
    LIMIT 1;
  END IF;

  SELECT * INTO v_wo
  FROM public.work_orders
  WHERE id = p_wo_id
  FOR UPDATE;

  IF v_wo.id IS NULL THEN
    RAISE EXCEPTION 'Work Order tidak ditemukan.';
  END IF;

  IF v_wo.status NOT IN ('Open', 'In Progress', 'Waiting Part', 'Kurang TTD') THEN
    RAISE EXCEPTION 'WO % berstatus "%", tidak bisa diselesaikan.', v_wo.wo_number, v_wo.status;
  END IF;

  IF v_wo.status = 'In Progress' AND v_wo.t_segmen IS NOT NULL THEN
    v_add_kerja := GREATEST(0, round(EXTRACT(EPOCH FROM (v_now - v_wo.t_segmen)) / 60.0)::integer);
  END IF;
  IF v_wo.status = 'Waiting Part' AND v_wo.t_tunggu IS NOT NULL THEN
    v_add_tunggu := GREATEST(0, round(EXTRACT(EPOCH FROM (v_now - v_wo.t_tunggu)) / 60.0)::integer);
  END IF;

  v_final_kerja := COALESCE(v_wo.menit_kerja, 0) + v_add_kerja;
  IF p_downtime_override IS NOT NULL AND p_downtime_override >= 0 AND p_downtime_override <= 100000 THEN
    v_final_kerja := p_downtime_override;
  END IF;
  v_final_tunggu := LEAST(100000, COALESCE(v_wo.menit_tunggu, 0) + v_add_tunggu);

  FOR v_part_elem IN SELECT * FROM jsonb_array_elements(COALESCE(p_parts, '[]'::jsonb))
  LOOP
    v_qty := COALESCE((v_part_elem ->> 'qty')::numeric, 0);
    IF v_qty <= 0 THEN CONTINUE; END IF;

    SELECT id, part_code, part_name, unit, unit_price INTO v_sp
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
      v_sp.id,
      v_qty,
      v_wo.id,
      v_wo.wo_number,
      'WO',
      v_wo.lokasi_wo,
      v_actor.full_name,
      format('Pemakaian WO %s', v_wo.wo_number),
      v_actor.id,
      v_uom_res.kode_satuan,
      v_uom_res.uom_id
    );

    INSERT INTO public.work_order_parts (
      work_order_id, sparepart_id, part_code, part_name,
      unit, uom_id, conversion_factor, qty_base, qty, unit_price, tx_id, created_by
    ) VALUES (
      v_wo.id, v_sp.id, v_sp.part_code, v_sp.part_name,
      v_uom_res.kode_satuan, v_uom_res.uom_id, v_uom_res.conversion_factor, v_qty_base,
      v_qty, ROUND(COALESCE(v_sp.unit_price, 0) * v_uom_res.conversion_factor, 2), v_tx_id, v_actor.id
    );

    IF v_first_part_id IS NULL THEN
      v_first_part_id := v_sp.id;
      v_first_part_qty := v_qty_base;
    END IF;
  END LOOP;

  FOR v_sig_elem IN SELECT * FROM jsonb_array_elements(COALESCE(p_signatures, '[]'::jsonb))
  LOOP
    IF trim(COALESCE(v_sig_elem ->> 'storage_path', '')) = '' THEN CONTINUE; END IF;
    INSERT INTO public.digital_signatures (
      modul, ref_code, ref_uuid, jenis, signer_name, signer_user_id, storage_path
    ) VALUES (
      'WO', v_wo.wo_number, v_wo.id, v_sig_elem ->> 'jenis',
      COALESCE(NULLIF(trim(v_sig_elem ->> 'signer_name'), ''), v_actor.full_name),
      v_actor.id, trim(v_sig_elem ->> 'storage_path')
    );
  END LOOP;

  SELECT EXISTS (
    SELECT 1 FROM public.digital_signatures
    WHERE modul = 'WO' AND ref_uuid = v_wo.id AND jenis = 'Teknisi1'
  ) INTO v_has_tek1;

  IF NOT v_has_tek1 THEN
    RAISE EXCEPTION 'Tanda tangan Teknisi 1 wajib dibubuhkan untuk menyelesaikan WO.';
  END IF;

  v_qc_done := (p_qc_status = 'N/A') OR EXISTS (
    SELECT 1 FROM public.digital_signatures
    WHERE modul = 'WO' AND ref_uuid = v_wo.id AND jenis = 'QC'
  );
  v_user_done := (p_user_status = 'N/A') OR EXISTS (
    SELECT 1 FROM public.digital_signatures
    WHERE modul = 'WO' AND ref_uuid = v_wo.id AND jenis = 'User'
  );

  v_next_status := CASE WHEN v_qc_done AND v_user_done THEN 'Done' ELSE 'Kurang TTD' END;

  UPDATE public.work_orders
  SET status = v_next_status,
      action_taken = trim(p_action_taken),
      penyebab = trim(COALESCE(p_penyebab, '')),
      detail_penyebab = trim(COALESCE(p_detail_penyebab, '')),
      rca = trim(COALESCE(p_rca, '')),
      menit_kerja = LEAST(100000, v_final_kerja),
      menit_tunggu = v_final_tunggu,
      downtime_minutes = LEAST(100000, v_final_kerja),
      t_segmen = NULL,
      t_tunggu = NULL,
      foto_before_path = CASE WHEN trim(COALESCE(p_foto_before_path, '')) <> '' THEN trim(p_foto_before_path) ELSE foto_before_path END,
      foto_before_url = CASE WHEN trim(COALESCE(p_foto_before_url, '')) <> '' THEN trim(p_foto_before_url) ELSE foto_before_url END,
      foto_after_path = CASE WHEN trim(COALESCE(p_foto_after_path, '')) <> '' THEN trim(p_foto_after_path) ELSE foto_after_path END,
      foto_after_url = CASE WHEN trim(COALESCE(p_foto_after_url, '')) <> '' THEN trim(p_foto_after_url) ELSE foto_after_url END,
      qc_status = CASE WHEN p_qc_status = 'N/A' THEN 'N/A' WHEN v_qc_done THEN 'Signed' ELSE 'Pending' END,
      qc_name = COALESCE(NULLIF(trim(p_qc_name), ''), qc_name),
      user_status = CASE WHEN p_user_status = 'N/A' THEN 'N/A' WHEN v_user_done THEN 'Signed' ELSE 'Pending' END,
      user_name = COALESCE(NULLIF(trim(p_user_name), ''), user_name),
      sparepart_id = COALESCE(sparepart_id, v_first_part_id),
      sparepart_qty = CASE WHEN sparepart_qty > 0 THEN sparepart_qty ELSE v_first_part_qty END,
      completed_at = COALESCE(completed_at, v_now),
      updated_at = v_now
  WHERE id = v_wo.id;

  INSERT INTO public.notifications (
    target_audience, judul, pesan, tautan_modul, ref_id, tipe, created_by
  ) VALUES (
    '["super_admin","admin"]'::jsonb,
    format('WO %s • %s', v_wo.wo_number, v_next_status),
    format('Diselesaikan oleh %s (kerja %s mnt).', v_actor.full_name, v_final_kerja),
    'wo_list', v_wo.wo_number,
    CASE WHEN v_next_status = 'Done' THEN 'sukses' ELSE 'waspada' END,
    v_actor.id
  );

  RETURN jsonb_build_object(
    'wo_number', v_wo.wo_number,
    'status', v_next_status,
    'menit_kerja', v_final_kerja,
    'menit_tunggu', v_final_tunggu
  );
END;
$$;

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

  v_started := COALESCE(p_started_at, now());
  v_finished := COALESCE(p_finished_at, now());
  IF v_finished < v_started THEN
    v_finished := v_finished + interval '1 day';
  END IF;
  v_durasi := GREATEST(0, round(EXTRACT(EPOCH FROM (v_finished - v_started)) / 60.0)::integer);

  IF NOT public.is_admin_or_super() THEN
    IF NOT public.is_within_shift_module_window(v_eff_date, v_eff_shift, 'activity') THEN
      RAISE EXCEPTION 'Jendela pengisian Activity Logbook Shift % sedang ditutup. Hubungi Admin untuk Extend di Database > Teknisi > Pengaturan Shift.', v_eff_shift;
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

  -- Potong stok sparepart atomik dengan konversi Multi-Satuan ke Satuan Dasar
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
      outstanding_code, status, temporary_sub_status, bagian, target_shift, created_by
    ) VALUES (
      v_out_code, 'Open', p_temporary_sub_status, p_bagian_dept, v_next_shift, v_user.id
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
    IF p_completion_status = 'Temporary' THEN
      UPDATE public.activity_outstandings
      SET status = 'Open',
          temporary_sub_status = p_temporary_sub_status,
          target_shift = v_next_shift,
          root_activity_id = COALESCE(root_activity_id, v_act_id),
          latest_activity_id = v_act_id,
          updated_at = now()
      WHERE id = v_out_id;

      UPDATE public.shift_handovers
      SET is_active_banner = false, updated_at = now()
      WHERE is_active_banner = true AND outstanding_ids ? v_out_id::text;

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
          latest_activity_id = v_act_id,
          closed_by_activity_id = v_act_id,
          closed_at = now(),
          updated_at = now()
      WHERE id = v_out_id;

      UPDATE public.shift_handovers
      SET is_active_banner = false, status = 'Diterima',
          diterima_user_id = v_user.id, diterima_oleh = v_user.full_name,
          diterima_username = v_user.username, diterima_pada = now(), updated_at = now()
      WHERE is_active_banner = true AND outstanding_ids ? v_out_id::text;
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
-- 12. Normalkan View `v_vendor_part_price_matrix` ke Satuan Dasar agar Rating Harga Vendor Apple-to-Apple
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_vendor_part_price_matrix
WITH (security_invoker = true)
AS
WITH po_unit_prices AS (
  SELECT
    COALESCE(poi.sparepart_id::text, upper(trim(poi.part_code)), upper(trim(poi.nama_barang))) AS part_key,
    poi.sparepart_id,
    COALESCE(NULLIF(trim(poi.part_code), ''), ms.part_code, '-') AS part_code,
    COALESCE(NULLIF(trim(poi.nama_barang), ''), ms.part_name, 'Item') AS nama_barang,
    COALESCE(ms.unit, NULLIF(trim(poi.satuan), ''), 'pcs') AS satuan,
    COALESCE(NULLIF(trim(poi.jenis), ''), ms.jenis, 'Sparepart') AS jenis,
    po.vendor_id,
    COALESCE(v.vendor_code, 'NON-MASTER') AS vendor_code,
    COALESCE(NULLIF(trim(v.nama_vendor), ''), NULLIF(trim(po.penyedia), ''), 'Tanpa Vendor') AS nama_vendor,
    COALESCE(NULLIF(poi.qty_base, 0), poi.qty * COALESCE(NULLIF(poi.conversion_factor, 0), 1)) AS qty,
    poi.total,
    ROUND(
      CASE
        WHEN COALESCE(NULLIF(poi.qty_base, 0), poi.qty * COALESCE(NULLIF(poi.conversion_factor, 0), 1)) > 0 AND poi.total > 0
          THEN poi.total / COALESCE(NULLIF(poi.qty_base, 0), poi.qty * COALESCE(NULLIF(poi.conversion_factor, 0), 1))
        ELSE poi.harga_satuan / COALESCE(NULLIF(poi.conversion_factor, 0), 1)
      END,
      4
    ) AS unit_price_effective,
    poi.durasi_po_ke_ro,
    po.tgl_po
  FROM public.purchase_order_items poi
  JOIN public.purchase_orders po ON po.id = poi.po_id
  LEFT JOIN public.vendors v ON v.id = po.vendor_id
  LEFT JOIN public.master_spareparts ms ON ms.id = poi.sparepart_id
  WHERE poi.ditutup = false
    AND po.ditutup = false
    AND poi.qty > 0
    AND (poi.total > 0 OR poi.harga_satuan > 0)
),
vendor_part_agg AS (
  SELECT
    part_key,
    MAX(sparepart_id::text)::uuid AS sparepart_id,
    MAX(part_code) AS part_code,
    MAX(nama_barang) AS nama_barang,
    MAX(satuan) AS satuan,
    MAX(jenis) AS jenis,
    vendor_id,
    MAX(vendor_code) AS vendor_code,
    nama_vendor,
    COUNT(*)::integer AS jumlah_po,
    SUM(qty)::numeric(14,2) AS total_qty,
    SUM(total)::numeric(18,2) AS total_nilai_po,
    ROUND(SUM(unit_price_effective * qty) / NULLIF(SUM(qty), 0), 2) AS avg_unit_price_vendor,
    MIN(unit_price_effective)::numeric(14,2) AS min_unit_price_vendor,
    MAX(unit_price_effective)::numeric(14,2) AS max_unit_price_vendor,
    ROUND(AVG(durasi_po_ke_ro)::numeric, 1) AS avg_lead_days,
    MAX(tgl_po) AS last_po_date
  FROM po_unit_prices
  GROUP BY part_key, vendor_id, nama_vendor
),
part_benchmark AS (
  SELECT
    part_key,
    COUNT(*)::integer AS vendor_count,
    ROUND(AVG(avg_unit_price_vendor), 2) AS part_avg_unit_price,
    MIN(avg_unit_price_vendor) AS part_min_unit_price,
    MAX(avg_unit_price_vendor) AS part_max_unit_price
  FROM vendor_part_agg
  GROUP BY part_key
)
SELECT
  vpa.part_key,
  vpa.sparepart_id,
  vpa.part_code,
  vpa.nama_barang,
  vpa.satuan,
  vpa.jenis,
  vpa.vendor_id,
  vpa.vendor_code,
  vpa.nama_vendor,
  vpa.jumlah_po,
  vpa.total_qty,
  vpa.total_nilai_po,
  vpa.avg_unit_price_vendor,
  vpa.min_unit_price_vendor,
  vpa.max_unit_price_vendor,
  pb.vendor_count,
  pb.part_avg_unit_price,
  pb.part_min_unit_price,
  pb.part_max_unit_price,
  ROUND(vpa.avg_unit_price_vendor - pb.part_avg_unit_price, 2) AS selisih_harga_unit,
  ROUND(
    CASE
      WHEN pb.part_avg_unit_price > 0
      THEN ((vpa.avg_unit_price_vendor - pb.part_avg_unit_price) / pb.part_avg_unit_price) * 100
      ELSE 0
    END,
    2
  ) AS deviasi_persen,
  vpa.avg_lead_days,
  vpa.last_po_date
FROM vendor_part_agg vpa
JOIN part_benchmark pb ON pb.part_key = vpa.part_key;

-- ----------------------------------------------------------------------------
-- 13. Hak Eksekusi RPC & Grant Tabel
-- ----------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sparepart_uom_conversions TO authenticated;

GRANT EXECUTE ON FUNCTION
  public.rpc_rebase_sparepart_base_uom(uuid, uuid, numeric),
  public.rpc_save_sparepart_with_uoms(jsonb, uuid, jsonb),
  public.fn_deduct_sparepart_stock(uuid, numeric, uuid, text, text, text, text, text, uuid, text, uuid),
  public.rpc_gudang_create_pr(date, text, text, jsonb, text),
  public.rpc_gudang_create_po(text, date, date, uuid, text, boolean, numeric, text, date, text, jsonb),
  public.rpc_gudang_receive_ro(uuid, text, date, text, jsonb),
  public.rpc_gudang_correct_ro(uuid, numeric, text),
  public.rpc_gudang_create_material_request(date, text, text, uuid, text, text, uuid, text, text, integer, text, text, jsonb),
  public.rpc_gudang_handover_request(uuid, text, text, text),
  public.rpc_complete_wo(uuid, text, text, text, text, integer, text, text, text, text, jsonb, jsonb, text, text, text, text),
  public.rpc_submit_activity_fr43(text, uuid, uuid, text, uuid, boolean, jsonb, jsonb, timestamptz, timestamptz, text, text, jsonb, text, jsonb, jsonb, jsonb, jsonb, jsonb, text, text, uuid, uuid, jsonb, jsonb, date, integer)
TO authenticated;

COMMIT;
