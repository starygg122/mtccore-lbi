-- ============================================================================
-- MTCCore LBI — FASE 4: Gudangku Lengkap
-- (Ringkasan Gudang, Belanja RO per Jenis, Rating Harga Vendor per Unit/Qty,
--  Pembelian PR/PO/RO Atomik, Permintaan Barang & DIT/RIT, Kalendar Terpadu,
--  Stok Aktual, Cocokkan Accurate, Mutasi & Reservasi, Stock Opname)
-- Idempoten & aman dijalankan berulang di Supabase SQL Editor.
-- ============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Helper Keamanan Gudangku & Resolusi User Aktif
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_current_app_user_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT u.id
  FROM public.users u
  WHERE u.is_active = true
    AND (
      u.auth_user_id = auth.uid()
      OR (
        auth.uid() IS NOT NULL
        AND lower(u.username) = split_part(lower(COALESCE(auth.jwt() ->> 'email', '')), '@', 1)
      )
    )
  ORDER BY (u.auth_user_id = auth.uid()) DESC
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_gudang_approver()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.current_app_user_role() IN ('super_admin', 'admin', 'admin_wh');
$$;

CREATE OR REPLACE FUNCTION public.fn_check_gudang_lock_date(p_tx_date date)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_lock_raw text;
  v_lock_date date;
BEGIN
  IF p_tx_date IS NULL OR public.is_super_admin() THEN
    RETURN;
  END IF;

  SELECT value #>> '{}' INTO v_lock_raw
  FROM public.app_settings
  WHERE key = 'GDK_KUNCI_SEBELUM'
  LIMIT 1;

  v_lock_raw := trim(COALESCE(v_lock_raw, ''));
  IF v_lock_raw ~ '^\d{4}-\d{2}-\d{2}$' THEN
    v_lock_date := v_lock_raw::date;
    IF p_tx_date < v_lock_date THEN
      RAISE EXCEPTION 'Transaksi bertanggal % terkunci oleh pengaturan Gudangku (kunci sebelum %).',
        to_char(p_tx_date, 'DD/MM/YYYY'), to_char(v_lock_date, 'DD/MM/YYYY');
    END IF;
  END IF;
END;
$$;

-- Helper generator kode berurutan atomik (advisory xact lock)
CREATE OR REPLACE FUNCTION public.fn_next_mov_code()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_next_seq integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('mov_code_gen'));
  SELECT COALESCE(MAX((regexp_match(id_mutasi, '(\d+)$'))[1]::integer), 0) + 1
  INTO v_next_seq
  FROM public.sparepart_transactions
  WHERE id_mutasi ~ '^MOV-\d+$';
  RETURN 'MOV-' || lpad(v_next_seq::text, 6, '0');
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. Perluasan public.sparepart_transactions (Pergerakan Stok + DIT/RIT)
-- ----------------------------------------------------------------------------
ALTER TABLE public.sparepart_transactions
  ADD COLUMN IF NOT EXISTS tanggal_transaksi date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Jakarta')::date,
  ADD COLUMN IF NOT EXISTS masuk numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS keluar numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS nomor_dit text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS tgl_dit date,
  ADD COLUMN IF NOT EXISTS nomor_rit text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS tgl_rit date,
  ADD COLUMN IF NOT EXISTS dit_oleh text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS rit_oleh text NOT NULL DEFAULT '';

DO $$
DECLARE
  c_name text;
BEGIN
  FOR c_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.sparepart_transactions'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%tx_type%'
  LOOP
    EXECUTE format('ALTER TABLE public.sparepart_transactions DROP CONSTRAINT %I', c_name);
  END LOOP;

  ALTER TABLE public.sparepart_transactions
    ADD CONSTRAINT sparepart_transactions_tx_type_check
    CHECK (tx_type IN ('IN', 'OUT', 'ADJUST', 'MASUK_RO', 'KELUAR', 'OPN', 'ADJ', 'SALDO_AWAL', 'RETUR'));
END $$;

-- Backfill masuk/keluar & tanggal_transaksi pada data historis
UPDATE public.sparepart_transactions
SET
  tanggal_transaksi = COALESCE(tanggal_transaksi, (created_at AT TIME ZONE 'Asia/Jakarta')::date),
  masuk = CASE
    WHEN masuk = 0 AND keluar = 0 AND tx_type IN ('IN', 'MASUK_RO', 'SALDO_AWAL', 'RETUR') THEN ABS(COALESCE(qty, 0))
    WHEN masuk = 0 AND keluar = 0 AND tx_type IN ('ADJUST', 'ADJ', 'OPN') AND COALESCE(qty, 0) > 0 THEN qty
    ELSE masuk
  END,
  keluar = CASE
    WHEN masuk = 0 AND keluar = 0 AND tx_type IN ('OUT', 'KELUAR') THEN ABS(COALESCE(qty, 0))
    WHEN masuk = 0 AND keluar = 0 AND tx_type IN ('ADJUST', 'ADJ', 'OPN') AND COALESCE(qty, 0) < 0 THEN ABS(qty)
    ELSE keluar
  END
WHERE masuk = 0 AND keluar = 0;

CREATE INDEX IF NOT EXISTS idx_sparepart_tx_tanggal ON public.sparepart_transactions (tanggal_transaksi DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sparepart_tx_type ON public.sparepart_transactions (tx_type, tanggal_transaksi DESC);
CREATE INDEX IF NOT EXISTS idx_sparepart_tx_doc_no ON public.sparepart_transactions (doc_no) WHERE doc_no <> '';
CREATE INDEX IF NOT EXISTS idx_sparepart_tx_dit ON public.sparepart_transactions (nomor_dit) WHERE nomor_dit <> '';

-- Perbarui fn_deduct_sparepart_stock agar juga mengisi `keluar` dan `tanggal_transaksi`
CREATE OR REPLACE FUNCTION public.fn_deduct_sparepart_stock(
  p_sparepart_id uuid,
  p_qty numeric,
  p_work_order_id uuid DEFAULT NULL,
  p_doc_no text DEFAULT '',
  p_ref_id text DEFAULT '',
  p_area_mesin text DEFAULT '',
  p_oleh text DEFAULT '',
  p_notes text DEFAULT '',
  p_user_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_part record;
  v_allow_minus boolean := false;
  v_allow_raw text;
  v_avail numeric;
  v_tx_id uuid;
  v_mutasi_code text;
  v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  IF p_qty IS NULL OR p_qty <= 0 THEN
    RAISE EXCEPTION 'Qty pemakaian sparepart harus lebih dari 0.';
  END IF;

  PERFORM public.fn_check_gudang_lock_date(v_today);

  SELECT value #>> '{}' INTO v_allow_raw
  FROM public.app_settings
  WHERE key = 'GDK_IZINKAN_MINUS'
  LIMIT 1;

  v_allow_minus := lower(COALESCE(v_allow_raw, 'tidak')) IN ('ya', 'true', '1');

  SELECT id, part_code, part_name, current_stock, COALESCE(stok_reservasi, 0) AS stok_reservasi, COALESCE(lacak_stok, true) AS lacak_stok
  INTO v_part
  FROM public.master_spareparts
  WHERE id = p_sparepart_id
  FOR UPDATE;

  IF v_part.id IS NULL THEN
    RAISE EXCEPTION 'Sparepart tidak ditemukan.';
  END IF;

  IF v_part.lacak_stok THEN
    v_avail := COALESCE(v_part.current_stock, 0) - COALESCE(v_part.stok_reservasi, 0);
    IF NOT v_allow_minus AND v_avail < p_qty THEN
      RAISE EXCEPTION 'Stok % (%) tidak mencukupi. Tersedia: %, diminta: %.',
        v_part.part_name, v_part.part_code, v_avail, p_qty;
    END IF;

    UPDATE public.master_spareparts
    SET current_stock = COALESCE(current_stock, 0) - p_qty,
        tgl_update_stok = now(),
        updated_at = now()
    WHERE id = v_part.id;
  END IF;

  v_mutasi_code := public.fn_next_mov_code();

  INSERT INTO public.sparepart_transactions (
    id_mutasi,
    tanggal_transaksi,
    sparepart_id,
    work_order_id,
    tx_type,
    qty,
    masuk,
    keluar,
    doc_no,
    ref_id,
    area_mesin,
    oleh_penerima,
    notes,
    created_by
  ) VALUES (
    v_mutasi_code,
    v_today,
    v_part.id,
    p_work_order_id,
    'OUT',
    p_qty,
    0,
    p_qty,
    COALESCE(p_doc_no, ''),
    COALESCE(p_ref_id, ''),
    COALESCE(p_area_mesin, ''),
    COALESCE(p_oleh, ''),
    COALESCE(p_notes, ''),
    p_user_id
  )
  RETURNING id INTO v_tx_id;

  RETURN v_tx_id;
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. Tabel Pembelian: PR, PO, RO
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.purchase_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  req_code text NOT NULL UNIQUE,
  tgl_pengajuan date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Jakarta')::date,
  diajukan_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  diajukan_oleh text NOT NULL DEFAULT '',
  nomor_pr text NOT NULL DEFAULT '',
  tgl_pr_acc date,
  approved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  approved_by_name text NOT NULL DEFAULT '',
  proyek text NOT NULL DEFAULT '',
  keterangan text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'Menunggu acc'
    CHECK (status IN ('Menunggu acc', 'Menunggu PO', 'Sebagian PO', 'Selesai PO', 'Dibatalkan')),
  batal boolean NOT NULL DEFAULT false,
  alasan_batal text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_purchase_requests_status_tgl ON public.purchase_requests (status, tgl_pengajuan DESC);
CREATE INDEX IF NOT EXISTS idx_purchase_requests_nomor_pr ON public.purchase_requests (nomor_pr) WHERE nomor_pr <> '';

CREATE TABLE IF NOT EXISTS public.purchase_request_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pr_id uuid NOT NULL REFERENCES public.purchase_requests(id) ON DELETE CASCADE,
  pr_line_code text NOT NULL UNIQUE,
  sparepart_id uuid REFERENCES public.master_spareparts(id) ON DELETE SET NULL,
  id_item text NOT NULL DEFAULT '',
  part_code text NOT NULL DEFAULT '',
  kode_sku_accurate text NOT NULL DEFAULT '',
  nama_barang text NOT NULL,
  jenis text NOT NULL DEFAULT 'Sparepart'
    CHECK (jenis IN ('Sparepart', 'Consumable', 'Tool', 'Jasa', 'Project')),
  tipe_item text NOT NULL DEFAULT 'Rutin',
  proyek text NOT NULL DEFAULT '',
  mesin text NOT NULL DEFAULT '',
  qty numeric(12,2) NOT NULL CHECK (qty > 0),
  qty_po numeric(12,2) NOT NULL DEFAULT 0 CHECK (qty_po >= 0),
  satuan text NOT NULL DEFAULT 'pcs',
  harga_estimasi numeric(14,2) NOT NULL DEFAULT 0 CHECK (harga_estimasi >= 0),
  total_estimasi numeric(16,2) NOT NULL DEFAULT 0,
  keterangan text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'Menunggu acc'
    CHECK (status IN ('Menunggu acc', 'Menunggu PO', 'Sebagian PO', 'Selesai PO', 'Dibatalkan')),
  batal boolean NOT NULL DEFAULT false,
  alasan_batal text NOT NULL DEFAULT '',
  material_request_item_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pr_items_pr_id ON public.purchase_request_items (pr_id);
CREATE INDEX IF NOT EXISTS idx_pr_items_sparepart ON public.purchase_request_items (sparepart_id);
CREATE INDEX IF NOT EXISTS idx_pr_items_status ON public.purchase_request_items (status);

CREATE TABLE IF NOT EXISTS public.purchase_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nomor_po text NOT NULL UNIQUE,
  tgl_po date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Jakarta')::date,
  est_tiba date,
  vendor_id uuid REFERENCES public.vendors(id) ON DELETE SET NULL,
  penyedia text NOT NULL DEFAULT '',
  ppn_enabled boolean NOT NULL DEFAULT true,
  ppn_pct numeric(5,2) NOT NULL DEFAULT 11 CHECK (ppn_pct >= 0 AND ppn_pct <= 100),
  subtotal numeric(16,2) NOT NULL DEFAULT 0,
  nilai_ppn numeric(16,2) NOT NULL DEFAULT 0,
  total numeric(16,2) NOT NULL DEFAULT 0,
  nomor_pa text NOT NULL DEFAULT '',
  tgl_pa date,
  status text NOT NULL DEFAULT 'Belum diterima'
    CHECK (status IN ('Belum diterima', 'Sebagian', 'Diterima', 'Ditutup')),
  ditutup boolean NOT NULL DEFAULT false,
  alasan_tutup text NOT NULL DEFAULT '',
  keterangan text NOT NULL DEFAULT '',
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_purchase_orders_tgl ON public.purchase_orders (tgl_po DESC);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_vendor ON public.purchase_orders (vendor_id);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_status ON public.purchase_orders (status);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_est_tiba ON public.purchase_orders (est_tiba) WHERE est_tiba IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.purchase_order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  po_id uuid NOT NULL REFERENCES public.purchase_orders(id) ON DELETE CASCADE,
  po_line_code text NOT NULL UNIQUE,
  pr_item_id uuid REFERENCES public.purchase_request_items(id) ON DELETE SET NULL,
  nomor_pr text NOT NULL DEFAULT '',
  sparepart_id uuid REFERENCES public.master_spareparts(id) ON DELETE SET NULL,
  id_item text NOT NULL DEFAULT '',
  part_code text NOT NULL DEFAULT '',
  nama_barang text NOT NULL,
  jenis text NOT NULL DEFAULT 'Sparepart'
    CHECK (jenis IN ('Sparepart', 'Consumable', 'Tool', 'Jasa', 'Project')),
  satuan text NOT NULL DEFAULT 'pcs',
  qty numeric(12,2) NOT NULL CHECK (qty > 0),
  harga_satuan numeric(14,2) NOT NULL DEFAULT 0 CHECK (harga_satuan >= 0),
  diskon numeric(14,2) NOT NULL DEFAULT 0 CHECK (diskon >= 0),
  ppn_enabled boolean NOT NULL DEFAULT true,
  ppn_pct numeric(5,2) NOT NULL DEFAULT 11 CHECK (ppn_pct >= 0 AND ppn_pct <= 100),
  subtotal numeric(16,2) NOT NULL DEFAULT 0,
  nilai_ppn numeric(16,2) NOT NULL DEFAULT 0,
  total numeric(16,2) NOT NULL DEFAULT 0,
  lacak_terima boolean NOT NULL DEFAULT true,
  ditutup boolean NOT NULL DEFAULT false,
  alasan_tutup text NOT NULL DEFAULT '',
  qty_diterima numeric(12,2) NOT NULL DEFAULT 0 CHECK (qty_diterima >= 0),
  sisa_qty numeric(12,2) NOT NULL DEFAULT 0,
  status_terima text NOT NULL DEFAULT 'Belum diterima'
    CHECK (status_terima IN ('Belum diterima', 'Sebagian', 'Diterima', 'Ditutup')),
  durasi_pr_ke_po integer,
  durasi_po_ke_ro integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_po_items_po_id ON public.purchase_order_items (po_id);
CREATE INDEX IF NOT EXISTS idx_po_items_pr_item ON public.purchase_order_items (pr_item_id);
CREATE INDEX IF NOT EXISTS idx_po_items_sparepart ON public.purchase_order_items (sparepart_id);
CREATE INDEX IF NOT EXISTS idx_po_items_status ON public.purchase_order_items (status_terima);

CREATE TABLE IF NOT EXISTS public.receiving_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nomor_ro text NOT NULL UNIQUE,
  po_id uuid NOT NULL REFERENCES public.purchase_orders(id) ON DELETE RESTRICT,
  nomor_po text NOT NULL DEFAULT '',
  tgl_ro date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Jakarta')::date,
  keterangan text NOT NULL DEFAULT '',
  diterima_oleh uuid REFERENCES public.users(id) ON DELETE SET NULL,
  diterima_oleh_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_receiving_orders_tgl ON public.receiving_orders (tgl_ro DESC);
CREATE INDEX IF NOT EXISTS idx_receiving_orders_po ON public.receiving_orders (po_id);

CREATE TABLE IF NOT EXISTS public.receiving_order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ro_id uuid NOT NULL REFERENCES public.receiving_orders(id) ON DELETE CASCADE,
  ro_line_code text NOT NULL UNIQUE,
  po_item_id uuid NOT NULL REFERENCES public.purchase_order_items(id) ON DELETE RESTRICT,
  sparepart_id uuid REFERENCES public.master_spareparts(id) ON DELETE SET NULL,
  id_item text NOT NULL DEFAULT '',
  part_code text NOT NULL DEFAULT '',
  nama_barang text NOT NULL,
  jenis text NOT NULL DEFAULT 'Sparepart'
    CHECK (jenis IN ('Sparepart', 'Consumable', 'Tool', 'Jasa', 'Project')),
  satuan text NOT NULL DEFAULT 'pcs',
  qty_diterima numeric(12,2) NOT NULL CHECK (qty_diterima >= 0),
  harga_satuan_efektif numeric(14,2) NOT NULL DEFAULT 0,
  nilai_ro numeric(16,2) NOT NULL DEFAULT 0,
  keterangan text NOT NULL DEFAULT '',
  tx_id uuid REFERENCES public.sparepart_transactions(id) ON DELETE SET NULL,
  is_corrected boolean NOT NULL DEFAULT false,
  corrected_reason text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ro_items_ro_id ON public.receiving_order_items (ro_id);
CREATE INDEX IF NOT EXISTS idx_ro_items_po_item ON public.receiving_order_items (po_item_id);
CREATE INDEX IF NOT EXISTS idx_ro_items_sparepart ON public.receiving_order_items (sparepart_id);
CREATE INDEX IF NOT EXISTS idx_ro_items_jenis ON public.receiving_order_items (jenis);

-- ----------------------------------------------------------------------------
-- 4. Tabel Reservasi, Permintaan Barang & DIT/RIT, Stock Opname
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sparepart_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reservation_code text NOT NULL UNIQUE,
  tanggal date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Jakarta')::date,
  sparepart_id uuid NOT NULL REFERENCES public.master_spareparts(id) ON DELETE RESTRICT,
  qty numeric(12,2) NOT NULL CHECK (qty > 0),
  untuk text NOT NULL DEFAULT '',
  oleh_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  oleh_nama text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'Aktif' CHECK (status IN ('Aktif', 'Selesai', 'Dibatalkan')),
  tgl_selesai timestamptz,
  tx_id uuid REFERENCES public.sparepart_transactions(id) ON DELETE SET NULL,
  keterangan text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_reservations_part_status ON public.sparepart_reservations (sparepart_id, status);
CREATE INDEX IF NOT EXISTS idx_reservations_tanggal ON public.sparepart_reservations (tanggal DESC);

CREATE TABLE IF NOT EXISTS public.material_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  req_code text NOT NULL UNIQUE,
  nomor_permintaan text NOT NULL UNIQUE,
  tanggal date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Jakarta')::date,
  area_departemen text NOT NULL DEFAULT 'Maintenance',
  prioritas text NOT NULL DEFAULT 'Normal' CHECK (prioritas IN ('Low', 'Normal', 'High', 'Urgent')),
  technician_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  nama_teknisi text NOT NULL DEFAULT '',
  akun_pemohon uuid REFERENCES public.users(id) ON DELETE SET NULL,
  akun_pemohon_name text NOT NULL DEFAULT '',
  no_wo_mesin text NOT NULL DEFAULT '',
  asset_id uuid REFERENCES public.master_assets(id) ON DELETE SET NULL,
  keterangan_tujuan text NOT NULL DEFAULT '',
  divisi_pengambil text NOT NULL DEFAULT 'Maintenance',
  shift integer NOT NULL DEFAULT 1 CHECK (shift BETWEEN 1 AND 3),
  status text NOT NULL DEFAULT 'Diajukan'
    CHECK (status IN ('Diajukan', 'Disetujui', 'Diserahkan', 'Ditolak', 'Dibatalkan')),
  ttd_pemohon_path text NOT NULL DEFAULT '',
  ttd_pemohon_url text NOT NULL DEFAULT '',
  persetujuan_oleh uuid REFERENCES public.users(id) ON DELETE SET NULL,
  persetujuan_oleh_name text NOT NULL DEFAULT '',
  tgl_persetujuan timestamptz,
  ttd_persetujuan_path text NOT NULL DEFAULT '',
  ttd_persetujuan_url text NOT NULL DEFAULT '',
  alasan_tolak_batal text NOT NULL DEFAULT '',
  diserahkan_oleh uuid REFERENCES public.users(id) ON DELETE SET NULL,
  diserahkan_oleh_name text NOT NULL DEFAULT '',
  tgl_diserahkan timestamptz,
  ttd_penyerahan_path text NOT NULL DEFAULT '',
  ttd_penyerahan_url text NOT NULL DEFAULT '',
  riwayat jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_material_requests_status_tgl ON public.material_requests (status, tanggal DESC);
CREATE INDEX IF NOT EXISTS idx_material_requests_tgl ON public.material_requests (tanggal DESC);

CREATE TABLE IF NOT EXISTS public.material_request_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.material_requests(id) ON DELETE CASCADE,
  req_line_code text NOT NULL UNIQUE,
  sparepart_id uuid REFERENCES public.master_spareparts(id) ON DELETE SET NULL,
  id_item text NOT NULL DEFAULT '',
  part_code text NOT NULL DEFAULT '',
  nama_barang text NOT NULL,
  satuan text NOT NULL DEFAULT 'pcs',
  qty numeric(12,2) NOT NULL CHECK (qty > 0),
  keterangan text NOT NULL DEFAULT '',
  barang_baru boolean NOT NULL DEFAULT false,
  nomor_pr_dibuat text NOT NULL DEFAULT '',
  nomor_dit text NOT NULL DEFAULT '',
  tgl_dit date,
  nomor_rit text NOT NULL DEFAULT '',
  tgl_rit date,
  dit_oleh text NOT NULL DEFAULT '',
  rit_oleh text NOT NULL DEFAULT '',
  status_dit_rit text NOT NULL DEFAULT 'Belum DIT'
    CHECK (status_dit_rit IN ('Belum DIT', 'Menunggu RIT', 'Selesai', 'Menunggu PR')),
  tx_id uuid REFERENCES public.sparepart_transactions(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mri_request_id ON public.material_request_items (request_id);
CREATE INDEX IF NOT EXISTS idx_mri_status_dit_rit ON public.material_request_items (status_dit_rit);
CREATE INDEX IF NOT EXISTS idx_mri_tgl_dit ON public.material_request_items (tgl_dit) WHERE tgl_dit IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_mri_tgl_rit ON public.material_request_items (tgl_rit) WHERE tgl_rit IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.stock_opnames (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  so_code text NOT NULL UNIQUE,
  doc_no text NOT NULL UNIQUE,
  nama_audit text NOT NULL,
  tanggal_audit date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Jakarta')::date,
  auditor_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  auditor_name text NOT NULL DEFAULT '',
  total_diperiksa integer NOT NULL DEFAULT 0,
  jumlah_kurang integer NOT NULL DEFAULT 0,
  jumlah_lebih integer NOT NULL DEFAULT 0,
  jumlah_sesuai integer NOT NULL DEFAULT 0,
  total_nilai_selisih numeric(16,2) NOT NULL DEFAULT 0,
  keterangan text NOT NULL DEFAULT '',
  rincian_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_stock_opnames_tgl ON public.stock_opnames (tanggal_audit DESC);

CREATE TABLE IF NOT EXISTS public.stock_opname_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  opname_id uuid NOT NULL REFERENCES public.stock_opnames(id) ON DELETE CASCADE,
  sparepart_id uuid NOT NULL REFERENCES public.master_spareparts(id) ON DELETE RESTRICT,
  part_code text NOT NULL,
  part_name text NOT NULL,
  unit text NOT NULL DEFAULT 'pcs',
  qty_sistem numeric(12,2) NOT NULL DEFAULT 0,
  qty_fisik numeric(12,2) NOT NULL DEFAULT 0,
  selisih numeric(12,2) NOT NULL DEFAULT 0,
  status_selisih text NOT NULL DEFAULT 'Sesuai' CHECK (status_selisih IN ('Sesuai', 'Kurang', 'Lebih')),
  harga_satuan numeric(14,2) NOT NULL DEFAULT 0,
  nilai_selisih numeric(16,2) NOT NULL DEFAULT 0,
  tx_id uuid REFERENCES public.sparepart_transactions(id) ON DELETE SET NULL,
  catatan text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_so_items_opname ON public.stock_opname_items (opname_id);

-- ----------------------------------------------------------------------------
-- 5. SQL Views Analitik Dinamis (security_invoker = true agar patuh RLS)
-- ----------------------------------------------------------------------------

-- 5A. Ringkasan Belanja berbasis hasil belanja RO dikelompokkan per Jenis
CREATE OR REPLACE VIEW public.v_ro_spending_by_jenis
WITH (security_invoker = true)
AS
SELECT
  EXTRACT(YEAR FROM ro.tgl_ro)::integer AS tahun,
  to_char(ro.tgl_ro, 'YYYY-MM') AS periode_bulan,
  COALESCE(NULLIF(trim(roi.jenis), ''), ms.jenis, 'Sparepart') AS jenis,
  COUNT(roi.id)::integer AS jumlah_baris_ro,
  COUNT(DISTINCT ro.id)::integer AS jumlah_dokumen_ro,
  COALESCE(SUM(roi.qty_diterima), 0)::numeric(14,2) AS total_qty_diterima,
  COALESCE(SUM(roi.nilai_ro), 0)::numeric(18,2) AS total_nilai_ro,
  MAX(ro.tgl_ro) AS tgl_ro_terakhir
FROM public.receiving_order_items roi
JOIN public.receiving_orders ro ON ro.id = roi.ro_id
LEFT JOIN public.master_spareparts ms ON ms.id = roi.sparepart_id
WHERE roi.qty_diterima > 0
GROUP BY
  EXTRACT(YEAR FROM ro.tgl_ro)::integer,
  to_char(ro.tgl_ro, 'YYYY-MM'),
  COALESCE(NULLIF(trim(roi.jenis), ''), ms.jenis, 'Sparepart');

-- 5B. Matriks Perbandingan Harga per Part per Vendor (Dinamis per Unit/Qty)
CREATE OR REPLACE VIEW public.v_vendor_part_price_matrix
WITH (security_invoker = true)
AS
WITH po_unit_prices AS (
  SELECT
    COALESCE(poi.sparepart_id::text, upper(trim(poi.part_code)), upper(trim(poi.nama_barang))) AS part_key,
    poi.sparepart_id,
    COALESCE(NULLIF(trim(poi.part_code), ''), ms.part_code, '-') AS part_code,
    COALESCE(NULLIF(trim(poi.nama_barang), ''), ms.part_name, 'Item') AS nama_barang,
    COALESCE(NULLIF(trim(poi.satuan), ''), ms.unit, 'pcs') AS satuan,
    COALESCE(NULLIF(trim(poi.jenis), ''), ms.jenis, 'Sparepart') AS jenis,
    po.vendor_id,
    COALESCE(v.vendor_code, 'NON-MASTER') AS vendor_code,
    COALESCE(NULLIF(trim(v.nama_vendor), ''), NULLIF(trim(po.penyedia), ''), 'Tanpa Vendor') AS nama_vendor,
    poi.qty,
    poi.total,
    ROUND(
      CASE
        WHEN poi.qty > 0 AND poi.total > 0 THEN poi.total / poi.qty
        ELSE poi.harga_satuan
      END,
      2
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

-- 5C. Rating Harga Vendor Agregat (Selisih positif terbesar = skor kemahalan tertinggi)
CREATE OR REPLACE VIEW public.v_vendor_price_ratings
WITH (security_invoker = true)
AS
WITH base AS (
  SELECT
    vendor_id,
    MAX(vendor_code) AS vendor_code,
    nama_vendor,
    COUNT(DISTINCT part_key)::integer AS jumlah_part,
    COUNT(DISTINCT part_key) FILTER (WHERE vendor_count >= 2)::integer AS jumlah_part_terbanding,
    SUM(jumlah_po)::integer AS total_po_baris,
    SUM(total_nilai_po)::numeric(18,2) AS total_nilai_po,
    ROUND(
      COALESCE(
        AVG(deviasi_persen) FILTER (WHERE vendor_count >= 2),
        AVG(deviasi_persen),
        0
      )::numeric,
      2
    ) AS avg_deviasi_persen,
    ROUND(COALESCE(MAX(deviasi_persen), 0)::numeric, 2) AS max_deviasi_persen,
    ROUND(COALESCE(AVG(selisih_harga_unit) FILTER (WHERE vendor_count >= 2), 0)::numeric, 2) AS avg_selisih_rupiah,
    ROUND(AVG(avg_lead_days)::numeric, 1) AS avg_lead_days,
    MAX(last_po_date) AS last_po_date
  FROM public.v_vendor_part_price_matrix
  GROUP BY vendor_id, nama_vendor
),
bounds AS (
  SELECT
    MIN(avg_deviasi_persen) AS min_dev,
    MAX(avg_deviasi_persen) AS max_dev
  FROM base
)
SELECT
  b.vendor_id,
  b.vendor_code,
  b.nama_vendor,
  b.jumlah_part,
  b.jumlah_part_terbanding,
  b.total_po_baris,
  b.total_nilai_po,
  b.avg_deviasi_persen,
  b.max_deviasi_persen,
  b.avg_selisih_rupiah,
  b.avg_lead_days,
  b.last_po_date,
  -- Skor kemahalan 1.00 (Termurah) s/d 5.00 (Termahal) berbasis deviasi dinamis
  ROUND(
    CASE
      WHEN bounds.max_dev = bounds.min_dev THEN
        CASE
          WHEN b.avg_deviasi_persen > 5 THEN 4.00
          WHEN b.avg_deviasi_persen < -5 THEN 2.00
          ELSE 3.00
        END
      ELSE
        1.00 + ((b.avg_deviasi_persen - bounds.min_dev) / NULLIF(bounds.max_dev - bounds.min_dev, 0)) * 4.00
    END::numeric,
    2
  ) AS rating_kemahalan,
  CASE
    WHEN b.avg_deviasi_persen >= 10 THEN 'Termahal'
    WHEN b.avg_deviasi_persen > 2 THEN 'Di Atas Rata-Rata'
    WHEN b.avg_deviasi_persen <= -5 THEN 'Termurah'
    ELSE 'Kompetitif'
  END AS kategori_harga
FROM base b
CROSS JOIN bounds
ORDER BY b.avg_deviasi_persen DESC, b.total_nilai_po DESC;

-- ----------------------------------------------------------------------------
-- 6. Fungsi RPC Atomik Fase 4 (SECURITY DEFINER + FOR UPDATE Row Lock)
-- ----------------------------------------------------------------------------

-- 6A. Buat PR Baru (Header REQ-YYYY-NNNN + Baris PRL-000001)
CREATE OR REPLACE FUNCTION public.rpc_gudang_create_pr(
  p_tgl_pengajuan date DEFAULT NULL,
  p_proyek text DEFAULT '',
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
  v_tgl date := COALESCE(p_tgl_pengajuan, (now() AT TIME ZONE 'Asia/Jakarta')::date);
  v_year text := to_char(v_tgl, 'YYYY');
  v_next_req integer;
  v_req_code text;
  v_pr_id uuid;
  v_next_prl integer;
  v_prl_code text;
  v_item jsonb;
  v_part record;
  v_qty numeric;
  v_harga numeric;
  v_jenis text;
  v_nama text;
  v_satuan text;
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

  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Minimal 1 baris barang wajib diisi pada Purchase Request.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('pr_req_code_' || v_year));
  SELECT COALESCE(MAX((regexp_match(req_code, '(\d+)$'))[1]::integer), 0) + 1
  INTO v_next_req
  FROM public.purchase_requests
  WHERE req_code ~ ('^REQ-' || v_year || '-\d+$');

  v_req_code := format('REQ-%s-%s', v_year, lpad(v_next_req::text, 4, '0'));

  INSERT INTO public.purchase_requests (
    req_code,
    tgl_pengajuan,
    diajukan_user_id,
    diajukan_oleh,
    proyek,
    keterangan,
    status
  ) VALUES (
    v_req_code,
    v_tgl,
    v_user_id,
    v_user_name,
    trim(COALESCE(p_proyek, '')),
    trim(COALESCE(p_keterangan, '')),
    'Menunggu acc'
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

    IF NULLIF(trim(COALESCE(v_item ->> 'sparepart_id', '')), '') IS NOT NULL THEN
      SELECT id, id_item, part_code, kode_sku_accurate, part_name, jenis, unit, unit_price, harga_po_terakhir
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

    v_satuan := COALESCE(NULLIF(trim(COALESCE(v_item ->> 'satuan', '')), ''), v_part.unit, 'pcs');
    IF v_harga = 0 AND v_part.id IS NOT NULL THEN
      v_harga := COALESCE(NULLIF(v_part.harga_po_terakhir, 0), v_part.unit_price, 0);
    END IF;

    v_next_prl := v_next_prl + 1;
    v_prl_code := 'PRL-' || lpad(v_next_prl::text, 6, '0');
    v_mri_id := NULLIF(trim(COALESCE(v_item ->> 'material_request_item_id', '')), '')::uuid;

    INSERT INTO public.purchase_request_items (
      pr_id,
      pr_line_code,
      sparepart_id,
      id_item,
      part_code,
      kode_sku_accurate,
      nama_barang,
      jenis,
      tipe_item,
      proyek,
      mesin,
      qty,
      satuan,
      harga_estimasi,
      total_estimasi,
      keterangan,
      status,
      material_request_item_id
    ) VALUES (
      v_pr_id,
      v_prl_code,
      v_part.id,
      COALESCE(v_part.id_item, ''),
      COALESCE(v_part.part_code, trim(COALESCE(v_item ->> 'part_code', ''))),
      COALESCE(v_part.kode_sku_accurate, trim(COALESCE(v_item ->> 'kode_sku_accurate', ''))),
      v_nama,
      v_jenis,
      COALESCE(NULLIF(trim(COALESCE(v_item ->> 'tipe_item', '')), ''), 'Rutin'),
      COALESCE(NULLIF(trim(COALESCE(v_item ->> 'proyek', '')), ''), trim(COALESCE(p_proyek, ''))),
      trim(COALESCE(v_item ->> 'mesin', '')),
      v_qty,
      v_satuan,
      v_harga,
      ROUND(v_qty * v_harga, 2),
      trim(COALESCE(v_item ->> 'keterangan', '')),
      'Menunggu acc',
      v_mri_id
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
    format('PR Baru %s Menunggu ACC', v_req_code),
    format('Diajukan oleh %s (%s baris barang).', v_user_name, v_count),
    'gdk_purchasing',
    v_req_code,
    'info',
    v_user_id
  );

  RETURN jsonb_build_object('id', v_pr_id, 'req_code', v_req_code, 'item_count', v_count);
END;
$$;

-- 6B. ACC Purchase Request (Menunggu acc -> Menunggu PO)
CREATE OR REPLACE FUNCTION public.rpc_gudang_approve_pr(
  p_pr_id uuid,
  p_nomor_pr text,
  p_tgl_pr_acc date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_user_name text;
  v_pr record;
  v_no_pr text := trim(COALESCE(p_nomor_pr, ''));
  v_tgl_acc date := COALESCE(p_tgl_pr_acc, (now() AT TIME ZONE 'Asia/Jakarta')::date);
BEGIN
  IF NOT public.is_gudang_approver() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin, Super Admin, atau Admin WH yang dapat menyetujui PR.';
  END IF;

  IF v_no_pr = '' THEN
    RAISE EXCEPTION 'Nomor PR resmi wajib diisi saat ACC.';
  END IF;

  PERFORM public.fn_check_gudang_lock_date(v_tgl_acc);

  SELECT * INTO v_pr
  FROM public.purchase_requests
  WHERE id = p_pr_id
  FOR UPDATE;

  IF v_pr.id IS NULL THEN
    RAISE EXCEPTION 'Purchase Request tidak ditemukan.';
  END IF;

  IF v_pr.batal OR v_pr.status = 'Dibatalkan' THEN
    RAISE EXCEPTION 'PR % sudah dibatalkan dan tidak dapat di-ACC.', v_pr.req_code;
  END IF;

  IF v_pr.status <> 'Menunggu acc' THEN
    RAISE EXCEPTION 'PR % berstatus % (hanya PR "Menunggu acc" yang dapat di-ACC).', v_pr.req_code, v_pr.status;
  END IF;

  v_user_id := public.get_current_app_user_id();
  SELECT full_name INTO v_user_name FROM public.users WHERE id = v_user_id;
  v_user_name := COALESCE(v_user_name, 'Admin Gudang');

  UPDATE public.purchase_requests
  SET
    nomor_pr = v_no_pr,
    tgl_pr_acc = v_tgl_acc,
    approved_by = v_user_id,
    approved_by_name = v_user_name,
    status = 'Menunggu PO',
    updated_at = now()
  WHERE id = p_pr_id;

  UPDATE public.purchase_request_items
  SET status = 'Menunggu PO', updated_at = now()
  WHERE pr_id = p_pr_id AND batal = false;

  UPDATE public.material_request_items mri
  SET nomor_pr_dibuat = v_no_pr, updated_at = now()
  FROM public.purchase_request_items pri
  WHERE pri.pr_id = p_pr_id
    AND pri.material_request_item_id = mri.id;

  INSERT INTO public.notifications (
    target_audience, judul, pesan, tautan_modul, ref_id, tipe, created_by
  ) VALUES (
    '["super_admin","admin","admin_wh","teknisi"]'::jsonb,
    format('PR %s Disetujui (%s)', v_pr.req_code, v_no_pr),
    format('Disetujui oleh %s. Siap diproses ke Purchase Order.', v_user_name),
    'gdk_purchasing',
    v_no_pr,
    'sukses',
    v_user_id
  );

  RETURN jsonb_build_object('id', p_pr_id, 'nomor_pr', v_no_pr, 'status', 'Menunggu PO');
END;
$$;

-- 6C. Batal Purchase Request (dengan alasan wajib)
CREATE OR REPLACE FUNCTION public.rpc_gudang_cancel_pr(
  p_pr_id uuid,
  p_alasan_batal text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pr record;
  v_alasan text := trim(COALESCE(p_alasan_batal, ''));
  v_has_po boolean;
BEGIN
  IF NOT public.is_gudang_approver() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin, Super Admin, atau Admin WH yang dapat membatalkan PR.';
  END IF;

  IF length(v_alasan) < 3 THEN
    RAISE EXCEPTION 'Alasan pembatalan PR wajib diisi (minimal 3 karakter).';
  END IF;

  SELECT * INTO v_pr
  FROM public.purchase_requests
  WHERE id = p_pr_id
  FOR UPDATE;

  IF v_pr.id IS NULL THEN
    RAISE EXCEPTION 'Purchase Request tidak ditemukan.';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.purchase_request_items pri
    JOIN public.purchase_order_items poi ON poi.pr_item_id = pri.id
    WHERE pri.pr_id = p_pr_id AND poi.ditutup = false
  ) INTO v_has_po;

  IF v_has_po THEN
    RAISE EXCEPTION 'PR % sudah memiliki PO aktif. Tutup PO terkait terlebih dahulu.', v_pr.req_code;
  END IF;

  UPDATE public.purchase_requests
  SET
    batal = true,
    alasan_batal = v_alasan,
    status = 'Dibatalkan',
    updated_at = now()
  WHERE id = p_pr_id;

  UPDATE public.purchase_request_items
  SET
    batal = true,
    alasan_batal = v_alasan,
    status = 'Dibatalkan',
    updated_at = now()
  WHERE pr_id = p_pr_id;

  RETURN jsonb_build_object('id', p_pr_id, 'status', 'Dibatalkan');
END;
$$;

-- 6D. Buat Purchase Order (PO) dari baris PR atau langsung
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
  v_next_pol integer;
  v_pol_code text;
  v_item jsonb;
  v_pr_item record;
  v_pr_hdr record;
  v_part record;
  v_qty numeric;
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
    nomor_po,
    tgl_po,
    est_tiba,
    vendor_id,
    penyedia,
    ppn_enabled,
    ppn_pct,
    nomor_pa,
    tgl_pa,
    keterangan,
    status,
    created_by,
    created_by_name
  ) VALUES (
    v_no_po,
    v_tgl_po,
    p_est_tiba,
    p_vendor_id,
    v_vendor_name,
    COALESCE(p_ppn_enabled, true),
    GREATEST(0, LEAST(100, COALESCE(p_ppn_pct, 11))),
    trim(COALESCE(p_nomor_pa, '')),
    p_tgl_pa,
    trim(COALESCE(p_keterangan, '')),
    'Belum diterima',
    v_user_id,
    v_user_name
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
      IF (v_pr_item.qty_po + v_qty) > v_pr_item.qty THEN
        RAISE EXCEPTION 'Qty PO (%) melebihi sisa qty PR % (sisa: %).',
          v_qty, v_pr_item.pr_line_code, (v_pr_item.qty - v_pr_item.qty_po);
      END IF;

      SELECT * INTO v_pr_hdr FROM public.purchase_requests WHERE id = v_pr_item.pr_id;
      v_durasi_pr_po := GREATEST(0, (v_tgl_po - COALESCE(v_pr_hdr.tgl_pr_acc, v_pr_hdr.tgl_pengajuan)));

      UPDATE public.purchase_request_items
      SET
        qty_po = qty_po + v_qty,
        status = CASE WHEN (qty_po + v_qty) >= qty THEN 'Selesai PO' ELSE 'Sebagian PO' END,
        updated_at = now()
      WHERE id = v_pr_item.id;

      IF NOT (v_pr_item.pr_id = ANY(v_pr_ids)) THEN
        v_pr_ids := array_append(v_pr_ids, v_pr_item.pr_id);
      END IF;
    END IF;

    IF COALESCE(NULLIF(trim(COALESCE(v_item ->> 'sparepart_id', '')), '')::uuid, v_pr_item.sparepart_id) IS NOT NULL THEN
      SELECT id, id_item, part_code, part_name, jenis, unit, lacak_stok
      INTO v_part
      FROM public.master_spareparts
      WHERE id = COALESCE(NULLIF(trim(COALESCE(v_item ->> 'sparepart_id', '')), '')::uuid, v_pr_item.sparepart_id);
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
      po_id,
      po_line_code,
      pr_item_id,
      nomor_pr,
      sparepart_id,
      id_item,
      part_code,
      nama_barang,
      jenis,
      satuan,
      qty,
      harga_satuan,
      diskon,
      ppn_enabled,
      ppn_pct,
      subtotal,
      nilai_ppn,
      total,
      lacak_terima,
      qty_diterima,
      sisa_qty,
      status_terima,
      durasi_pr_ke_po
    ) VALUES (
      v_po_id,
      v_pol_code,
      v_pr_item.id,
      COALESCE(v_pr_hdr.nomor_pr, trim(COALESCE(v_item ->> 'nomor_pr', ''))),
      v_part.id,
      COALESCE(v_part.id_item, v_pr_item.id_item, ''),
      COALESCE(v_part.part_code, v_pr_item.part_code, trim(COALESCE(v_item ->> 'part_code', ''))),
      COALESCE(NULLIF(trim(COALESCE(v_item ->> 'nama_barang', '')), ''), v_pr_item.nama_barang, v_part.part_name, 'Item PO'),
      COALESCE(NULLIF(trim(COALESCE(v_item ->> 'jenis', '')), ''), v_pr_item.jenis, v_part.jenis, 'Sparepart'),
      COALESCE(NULLIF(trim(COALESCE(v_item ->> 'satuan', '')), ''), v_pr_item.satuan, v_part.unit, 'pcs'),
      v_qty,
      v_harga,
      v_diskon,
      COALESCE(p_ppn_enabled, true),
      GREATEST(0, LEAST(100, COALESCE(p_ppn_pct, 11))),
      v_line_sub,
      v_line_ppn,
      v_line_tot,
      COALESCE((v_item ->> 'lacak_terima')::boolean, true),
      0,
      v_qty,
      'Belum diterima',
      v_durasi_pr_po
    );

    -- Update harga PO terakhir di Master Sparepart (harga per unit efektif)
    IF v_part.id IS NOT NULL AND v_harga > 0 THEN
      UPDATE public.master_spareparts
      SET
        harga_po_terakhir = ROUND(v_line_tot / v_qty, 2),
        harga_valid = CASE WHEN COALESCE(unit_price, 0) > 0 THEN unit_price ELSE ROUND(v_line_tot / v_qty, 2) END,
        updated_at = now()
      WHERE id = v_part.id;
    END IF;
  END LOOP;

  UPDATE public.purchase_orders
  SET subtotal = v_sum_sub, nilai_ppn = v_sum_ppn, total = v_sum_tot, updated_at = now()
  WHERE id = v_po_id;

  -- Sinkronkan status header PR terkait
  FOREACH v_pr_loop IN ARRAY v_pr_ids
  LOOP
    SELECT
      bool_and(status = 'Selesai PO' OR batal = true),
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
    'gdk_purchasing',
    v_no_po,
    'info',
    v_user_id
  );

  RETURN jsonb_build_object('id', v_po_id, 'nomor_po', v_no_po, 'total', v_sum_tot);
END;
$$;

-- 6E. Tutup PO secara manual dengan alasan
CREATE OR REPLACE FUNCTION public.rpc_gudang_close_po(
  p_po_id uuid,
  p_alasan_tutup text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_po record;
  v_alasan text := trim(COALESCE(p_alasan_tutup, ''));
BEGIN
  IF NOT public.is_gudang_approver() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin, Super Admin, atau Admin WH yang dapat menutup PO.';
  END IF;

  IF length(v_alasan) < 3 THEN
    RAISE EXCEPTION 'Alasan penutupan PO wajib diisi (minimal 3 karakter).';
  END IF;

  SELECT * INTO v_po FROM public.purchase_orders WHERE id = p_po_id FOR UPDATE;
  IF v_po.id IS NULL THEN
    RAISE EXCEPTION 'Purchase Order tidak ditemukan.';
  END IF;

  UPDATE public.purchase_orders
  SET ditutup = true, alasan_tutup = v_alasan, status = 'Ditutup', updated_at = now()
  WHERE id = p_po_id;

  UPDATE public.purchase_order_items
  SET
    ditutup = true,
    alasan_tutup = v_alasan,
    status_terima = CASE WHEN status_terima = 'Diterima' THEN 'Diterima' ELSE 'Ditutup' END,
    updated_at = now()
  WHERE po_id = p_po_id;

  RETURN jsonb_build_object('id', p_po_id, 'status', 'Ditutup');
END;
$$;

-- 6F. Penerimaan Barang (Receiving Order / RO) Atomik (`FOR UPDATE` Lock)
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
  v_tgl_mulai_raw text;
  v_tgl_mulai_stok date := DATE '2026-10-17';
  v_item jsonb;
  v_poi record;
  v_part record;
  v_qty numeric;
  v_unit_eff numeric;
  v_nilai_ro numeric;
  v_tx_id uuid;
  v_mutasi_code text;
  v_all_received boolean;
  v_any_received boolean;
  v_received_lines integer := 0;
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

  SELECT value #>> '{}' INTO v_tgl_mulai_raw
  FROM public.app_settings
  WHERE key = 'GDK_TGL_MULAI_STOK'
  LIMIT 1;
  IF trim(COALESCE(v_tgl_mulai_raw, '')) ~ '^\d{4}-\d{2}-\d{2}$' THEN
    v_tgl_mulai_stok := trim(v_tgl_mulai_raw)::date;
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
    nomor_ro,
    po_id,
    nomor_po,
    tgl_ro,
    keterangan,
    diterima_oleh,
    diterima_oleh_name
  ) VALUES (
    v_nomor_ro,
    v_po.id,
    v_po.nomor_po,
    v_tgl_ro,
    trim(COALESCE(p_keterangan, '')),
    v_user_id,
    v_user_name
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
    IF v_qty > v_poi.sisa_qty THEN
      RAISE EXCEPTION 'Qty terima (%) melebihi sisa qty pada baris PO % (sisa: %).',
        v_qty, v_poi.po_line_code, v_poi.sisa_qty;
    END IF;

    v_unit_eff := CASE
      WHEN v_poi.qty > 0 AND v_poi.total > 0 THEN ROUND(v_poi.total / v_poi.qty, 2)
      ELSE v_poi.harga_satuan
    END;
    v_nilai_ro := ROUND(v_qty * v_unit_eff, 2);

    v_tx_id := NULL;
    IF v_poi.sparepart_id IS NOT NULL AND v_tgl_ro >= v_tgl_mulai_stok THEN
      SELECT id, part_code, part_name, COALESCE(lacak_stok, true) AS lacak_stok
      INTO v_part
      FROM public.master_spareparts
      WHERE id = v_poi.sparepart_id
      FOR UPDATE;

      IF v_part.id IS NOT NULL AND v_part.lacak_stok THEN
        UPDATE public.master_spareparts
        SET
          current_stock = COALESCE(current_stock, 0) + v_qty,
          harga_po_terakhir = CASE WHEN v_unit_eff > 0 THEN v_unit_eff ELSE harga_po_terakhir END,
          tgl_update_stok = now(),
          updated_at = now()
        WHERE id = v_part.id;

        v_mutasi_code := public.fn_next_mov_code();
        INSERT INTO public.sparepart_transactions (
          id_mutasi,
          tanggal_transaksi,
          sparepart_id,
          tx_type,
          qty,
          masuk,
          keluar,
          doc_no,
          ref_id,
          area_mesin,
          oleh_penerima,
          notes,
          created_by
        ) VALUES (
          v_mutasi_code,
          v_tgl_ro,
          v_part.id,
          'MASUK_RO',
          v_qty,
          v_qty,
          0,
          v_nomor_ro,
          v_poi.po_line_code,
          v_po.penyedia,
          v_user_name,
          format('Masuk RO %s (PO %s)', v_nomor_ro, v_po.nomor_po),
          v_user_id
        )
        RETURNING id INTO v_tx_id;
      END IF;
    END IF;

    v_next_rol := v_next_rol + 1;
    v_rol_code := 'ROL-' || lpad(v_next_rol::text, 6, '0');

    INSERT INTO public.receiving_order_items (
      ro_id,
      ro_line_code,
      po_item_id,
      sparepart_id,
      id_item,
      part_code,
      nama_barang,
      jenis,
      satuan,
      qty_diterima,
      harga_satuan_efektif,
      nilai_ro,
      keterangan,
      tx_id
    ) VALUES (
      v_ro_id,
      v_rol_code,
      v_poi.id,
      v_poi.sparepart_id,
      v_poi.id_item,
      v_poi.part_code,
      v_poi.nama_barang,
      v_poi.jenis,
      v_poi.satuan,
      v_qty,
      v_unit_eff,
      v_nilai_ro,
      trim(COALESCE(v_item ->> 'keterangan', p_keterangan, '')),
      v_tx_id
    );

    UPDATE public.purchase_order_items
    SET
      qty_diterima = qty_diterima + v_qty,
      sisa_qty = GREATEST(0, qty - (qty_diterima + v_qty)),
      status_terima = CASE
        WHEN (qty_diterima + v_qty) >= qty THEN 'Diterima'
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
    format('%s baris diterima dari %s oleh %s.', v_received_lines, v_po.penyedia, v_user_name),
    'gdk_purchasing',
    v_nomor_ro,
    'sukses',
    v_user_id
  );

  RETURN jsonb_build_object('id', v_ro_id, 'nomor_ro', v_nomor_ro, 'received_lines', v_received_lines);
END;
$$;

-- 6G. Koreksi History RO Atomik (menyesuaikan PO & stok Gudangku)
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
  v_delta numeric;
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
  v_delta := p_new_qty - v_roi.qty_diterima;
  v_new_poi_received := v_poi.qty_diterima + v_delta;

  IF v_new_poi_received < 0 OR v_new_poi_received > v_poi.qty THEN
    RAISE EXCEPTION 'Qty koreksi menyebabkan total diterima PO (%) di luar rentang 0..%.',
      v_new_poi_received, v_poi.qty;
  END IF;

  v_user_id := public.get_current_app_user_id();
  SELECT full_name INTO v_user_name FROM public.users WHERE id = v_user_id;
  v_user_name := COALESCE(v_user_name, 'Admin Gudang');

  IF v_delta <> 0 AND v_roi.tx_id IS NOT NULL AND v_roi.sparepart_id IS NOT NULL THEN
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

      IF v_delta < 0 THEN
        SELECT value #>> '{}' INTO v_allow_minus_raw
        FROM public.app_settings
        WHERE key = 'GDK_IZINKAN_MINUS'
        LIMIT 1;
        v_allow_minus := lower(COALESCE(v_allow_minus_raw, 'tidak')) IN ('ya', 'true', '1');

        IF NOT v_allow_minus AND (COALESCE(v_part_stock.current_stock, 0) + v_delta - v_part_stock.stok_reservasi) < 0 THEN
          RAISE EXCEPTION 'Koreksi turun RO ditolak: stok tersedia % tidak mencukupi untuk dikurangi sebesar %.',
            v_part_stock.part_code, ABS(v_delta);
        END IF;
      END IF;
    END;

    UPDATE public.master_spareparts
    SET
      current_stock = COALESCE(current_stock, 0) + v_delta,
      tgl_update_stok = now(),
      updated_at = now()
    WHERE id = v_roi.sparepart_id;

    v_mutasi_code := public.fn_next_mov_code();
    INSERT INTO public.sparepart_transactions (
      id_mutasi,
      tanggal_transaksi,
      sparepart_id,
      tx_type,
      qty,
      masuk,
      keluar,
      doc_no,
      ref_id,
      oleh_penerima,
      notes,
      created_by
    ) VALUES (
      v_mutasi_code,
      (now() AT TIME ZONE 'Asia/Jakarta')::date,
      v_roi.sparepart_id,
      'ADJ',
      v_delta,
      CASE WHEN v_delta > 0 THEN v_delta ELSE 0 END,
      CASE WHEN v_delta < 0 THEN ABS(v_delta) ELSE 0 END,
      v_ro.nomor_ro,
      v_roi.ro_line_code,
      v_user_name,
      format('Koreksi RO %s (%s -> %s): %s', v_roi.ro_line_code, v_roi.qty_diterima, p_new_qty, v_alasan),
      v_user_id
    );
  END IF;

  UPDATE public.receiving_order_items
  SET
    qty_diterima = p_new_qty,
    nilai_ro = ROUND(p_new_qty * harga_satuan_efektif, 2),
    is_corrected = true,
    corrected_reason = v_alasan,
    updated_at = now()
  WHERE id = v_roi.id;

  UPDATE public.purchase_order_items
  SET
    qty_diterima = v_new_poi_received,
    sisa_qty = GREATEST(0, qty - v_new_poi_received),
    status_terima = CASE
      WHEN ditutup THEN 'Ditutup'
      WHEN v_new_poi_received >= qty THEN 'Diterima'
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

  RETURN jsonb_build_object('id', v_roi.id, 'new_qty', p_new_qty, 'delta', v_delta);
END;
$$;

-- 6H. Buat Permintaan Barang (RQH-000001 / MTC-REQ-0001 + RQL-000001)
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
  v_qty numeric;
  v_baru boolean;
  v_nama text;
  v_satuan text;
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

  -- Validasi ketat: super_admin & viewer tidak boleh disimpan sebagai technician_id lapangan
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
    req_code,
    nomor_permintaan,
    tanggal,
    area_departemen,
    prioritas,
    technician_id,
    nama_teknisi,
    akun_pemohon,
    akun_pemohon_name,
    no_wo_mesin,
    asset_id,
    keterangan_tujuan,
    divisi_pengambil,
    shift,
    status,
    ttd_pemohon_path,
    ttd_pemohon_url,
    riwayat
  ) VALUES (
    v_req_code,
    v_no_req,
    v_tgl,
    COALESCE(NULLIF(trim(p_area_departemen), ''), 'Maintenance'),
    CASE WHEN p_prioritas IN ('Low', 'Normal', 'High', 'Urgent') THEN p_prioritas ELSE 'Normal' END,
    v_tech_id,
    v_tech_name,
    v_user_id,
    v_user_name,
    trim(COALESCE(p_no_wo_mesin, '')),
    p_asset_id,
    trim(COALESCE(p_keterangan_tujuan, '')),
    COALESCE(NULLIF(trim(p_divisi_pengambil), ''), 'Maintenance'),
    LEAST(3, GREATEST(1, COALESCE(p_shift, 1))),
    'Diajukan',
    trim(COALESCE(p_ttd_pemohon_path, '')),
    trim(COALESCE(p_ttd_pemohon_url, '')),
    jsonb_build_array(
      jsonb_build_object(
        'waktu', now(),
        'aksi', 'Diajukan',
        'oleh', v_user_name,
        'catatan', trim(COALESCE(p_keterangan_tujuan, ''))
      )
    )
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

    IF NOT v_baru AND NULLIF(trim(COALESCE(v_item ->> 'sparepart_id', '')), '') IS NOT NULL THEN
      SELECT id, id_item, part_code, part_name, unit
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
    v_satuan := COALESCE(NULLIF(trim(COALESCE(v_item ->> 'satuan', '')), ''), v_part.unit, 'pcs');

    v_next_rql := v_next_rql + 1;
    v_rql_code := 'RQL-' || lpad(v_next_rql::text, 6, '0');

    INSERT INTO public.material_request_items (
      request_id,
      req_line_code,
      sparepart_id,
      id_item,
      part_code,
      nama_barang,
      satuan,
      qty,
      keterangan,
      barang_baru,
      status_dit_rit
    ) VALUES (
      v_req_id,
      v_rql_code,
      v_part.id,
      COALESCE(v_part.id_item, ''),
      COALESCE(v_part.part_code, ''),
      v_nama,
      v_satuan,
      v_qty,
      trim(COALESCE(v_item ->> 'keterangan', '')),
      v_baru,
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
    'gdk_request',
    v_no_req,
    CASE WHEN p_prioritas = 'Urgent' THEN 'waspada' ELSE 'info' END,
    v_user_id
  );

  RETURN jsonb_build_object('id', v_req_id, 'req_code', v_req_code, 'nomor_permintaan', v_no_req);
END;
$$;

-- 6I. Persetujuan / Penolakan Permintaan Barang
CREATE OR REPLACE FUNCTION public.rpc_gudang_approve_material_request(
  p_request_id uuid,
  p_action text, -- 'Disetujui' | 'Ditolak' | 'Dibatalkan'
  p_alasan text DEFAULT '',
  p_ttd_path text DEFAULT '',
  p_ttd_url text DEFAULT ''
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
  v_alasan text := trim(COALESCE(p_alasan, ''));
BEGIN
  IF NOT public.is_gudang_approver() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin, Super Admin, atau Admin WH yang dapat memproses persetujuan.';
  END IF;

  IF p_action NOT IN ('Disetujui', 'Ditolak', 'Dibatalkan') THEN
    RAISE EXCEPTION 'Aksi persetujuan tidak valid: %', p_action;
  END IF;

  IF p_action IN ('Ditolak', 'Dibatalkan') AND length(v_alasan) < 3 THEN
    RAISE EXCEPTION 'Alasan penolakan/pembatalan wajib diisi (minimal 3 karakter).';
  END IF;

  SELECT * INTO v_req FROM public.material_requests WHERE id = p_request_id FOR UPDATE;
  IF v_req.id IS NULL THEN
    RAISE EXCEPTION 'Permintaan Barang tidak ditemukan.';
  END IF;

  IF p_action = 'Disetujui' AND v_req.status <> 'Diajukan' THEN
    RAISE EXCEPTION 'Permintaan % berstatus % (hanya status Diajukan yang dapat disetujui).',
      v_req.nomor_permintaan, v_req.status;
  END IF;

  IF v_req.status = 'Diserahkan' THEN
    RAISE EXCEPTION 'Permintaan % sudah diserahkan dan stok telah dipotong.', v_req.nomor_permintaan;
  END IF;

  v_user_id := public.get_current_app_user_id();
  SELECT full_name INTO v_user_name FROM public.users WHERE id = v_user_id;
  v_user_name := COALESCE(v_user_name, 'Admin Gudang');

  UPDATE public.material_requests
  SET
    status = p_action,
    persetujuan_oleh = v_user_id,
    persetujuan_oleh_name = v_user_name,
    tgl_persetujuan = now(),
    ttd_persetujuan_path = COALESCE(NULLIF(trim(p_ttd_path), ''), ttd_persetujuan_path),
    ttd_persetujuan_url = COALESCE(NULLIF(trim(p_ttd_url), ''), ttd_persetujuan_url),
    alasan_tolak_batal = CASE WHEN p_action IN ('Ditolak', 'Dibatalkan') THEN v_alasan ELSE alasan_tolak_batal END,
    riwayat = riwayat || jsonb_build_array(
      jsonb_build_object('waktu', now(), 'aksi', p_action, 'oleh', v_user_name, 'catatan', v_alasan)
    ),
    updated_at = now()
  WHERE id = p_request_id;

  INSERT INTO public.notifications (
    target_audience, judul, pesan, tautan_modul, ref_id, tipe, created_by
  ) VALUES (
    '["super_admin","admin","admin_wh","teknisi"]'::jsonb,
    format('Permintaan %s • %s', v_req.nomor_permintaan, p_action),
    format('Diproses oleh %s%s.', v_user_name, CASE WHEN v_alasan <> '' THEN ' — ' || v_alasan ELSE '' END),
    'gdk_request',
    v_req.nomor_permintaan,
    CASE WHEN p_action = 'Disetujui' THEN 'sukses' ELSE 'waspada' END,
    v_user_id
  );

  RETURN jsonb_build_object('id', p_request_id, 'status', p_action);
END;
$$;

-- 6J. Penyerahan Permintaan Barang + TTD Kanvas + Potong Stok Atomik (`FOR UPDATE`)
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

  -- Lock & potong stok item berurutan berdasarkan sparepart_id untuk mencegah deadlock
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
        p_user_id := v_user_id
      );

      -- Sinkronkan info DIT/RIT jika sudah diisi sebelumnya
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
      jsonb_build_object(
        'waktu', now(),
        'aksi', 'Diserahkan',
        'oleh', v_user_name,
        'catatan', trim(COALESCE(p_catatan, ''))
      )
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
    'gdk_request',
    v_req.nomor_permintaan,
    'sukses',
    v_user_id
  );

  RETURN jsonb_build_object('id', p_request_id, 'status', 'Diserahkan', 'deducted_items', v_deducted_count);
END;
$$;

-- 6K. Update Tracking DIT / RIT per Baris Permintaan (+ sinkron ke sparepart_transactions)
CREATE OR REPLACE FUNCTION public.rpc_gudang_update_dit_rit(
  p_req_item_id uuid,
  p_nomor_dit text DEFAULT '',
  p_tgl_dit date DEFAULT NULL,
  p_nomor_rit text DEFAULT '',
  p_tgl_rit date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_user_name text;
  v_item record;
  v_no_dit text := trim(COALESCE(p_nomor_dit, ''));
  v_no_rit text := trim(COALESCE(p_nomor_rit, ''));
  v_new_status text;
  v_dit_oleh text;
  v_rit_oleh text;
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak: role Anda tidak dapat memperbarui DIT/RIT.';
  END IF;

  SELECT * INTO v_item FROM public.material_request_items WHERE id = p_req_item_id FOR UPDATE;
  IF v_item.id IS NULL THEN
    RAISE EXCEPTION 'Baris Permintaan Barang tidak ditemukan.';
  END IF;

  v_user_id := public.get_current_app_user_id();
  SELECT full_name INTO v_user_name FROM public.users WHERE id = v_user_id;
  v_user_name := COALESCE(v_user_name, 'Petugas MTC');

  v_dit_oleh := CASE
    WHEN v_no_dit <> '' AND v_item.nomor_dit = '' THEN v_user_name
    WHEN v_no_dit <> '' THEN COALESCE(NULLIF(v_item.dit_oleh, ''), v_user_name)
    ELSE ''
  END;

  v_rit_oleh := CASE
    WHEN v_no_rit <> '' AND v_item.nomor_rit = '' THEN v_user_name
    WHEN v_no_rit <> '' THEN COALESCE(NULLIF(v_item.rit_oleh, ''), v_user_name)
    ELSE ''
  END;

  v_new_status := CASE
    WHEN v_item.barang_baru AND v_no_dit = '' AND v_no_rit = '' THEN 'Menunggu PR'
    WHEN v_no_dit <> '' AND v_no_rit <> '' THEN 'Selesai'
    WHEN v_no_dit <> '' THEN 'Menunggu RIT'
    ELSE 'Belum DIT'
  END;

  UPDATE public.material_request_items
  SET
    nomor_dit = v_no_dit,
    tgl_dit = CASE WHEN v_no_dit <> '' THEN COALESCE(p_tgl_dit, v_item.tgl_dit, (now() AT TIME ZONE 'Asia/Jakarta')::date) ELSE NULL END,
    nomor_rit = v_no_rit,
    tgl_rit = CASE WHEN v_no_rit <> '' THEN COALESCE(p_tgl_rit, v_item.tgl_rit, (now() AT TIME ZONE 'Asia/Jakarta')::date) ELSE NULL END,
    dit_oleh = v_dit_oleh,
    rit_oleh = v_rit_oleh,
    status_dit_rit = v_new_status,
    updated_at = now()
  WHERE id = p_req_item_id;

  IF v_item.tx_id IS NOT NULL THEN
    UPDATE public.sparepart_transactions
    SET
      nomor_dit = v_no_dit,
      tgl_dit = CASE WHEN v_no_dit <> '' THEN COALESCE(p_tgl_dit, v_item.tgl_dit, (now() AT TIME ZONE 'Asia/Jakarta')::date) ELSE NULL END,
      nomor_rit = v_no_rit,
      tgl_rit = CASE WHEN v_no_rit <> '' THEN COALESCE(p_tgl_rit, v_item.tgl_rit, (now() AT TIME ZONE 'Asia/Jakarta')::date) ELSE NULL END,
      dit_oleh = v_dit_oleh,
      rit_oleh = v_rit_oleh
    WHERE id = v_item.tx_id;
  END IF;

  RETURN jsonb_build_object('id', p_req_item_id, 'status_dit_rit', v_new_status);
END;
$$;

-- 6L. Reservasi Stok Atomik (`CREATE` | `RELEASE` | `COMPLETE`)
CREATE OR REPLACE FUNCTION public.rpc_gudang_reserve_stock(
  p_action text,
  p_sparepart_id uuid DEFAULT NULL,
  p_qty numeric DEFAULT 0,
  p_untuk text DEFAULT '',
  p_keterangan text DEFAULT '',
  p_reservation_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_user_name text;
  v_part record;
  v_rsv record;
  v_avail numeric;
  v_next_rsv integer;
  v_rsv_code text;
  v_new_id uuid;
  v_tx_id uuid;
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak: role Anda tidak diizinkan mengelola reservasi stok.';
  END IF;

  v_user_id := public.get_current_app_user_id();
  SELECT full_name INTO v_user_name FROM public.users WHERE id = v_user_id;
  v_user_name := COALESCE(v_user_name, 'Petugas MTC');

  IF p_action = 'CREATE' THEN
    IF p_sparepart_id IS NULL OR p_qty IS NULL OR p_qty <= 0 THEN
      RAISE EXCEPTION 'Sparepart dan qty reservasi (> 0) wajib diisi.';
    END IF;

    SELECT id, part_code, part_name, current_stock, COALESCE(stok_reservasi, 0) AS stok_reservasi
    INTO v_part
    FROM public.master_spareparts
    WHERE id = p_sparepart_id
    FOR UPDATE;

    IF v_part.id IS NULL THEN
      RAISE EXCEPTION 'Sparepart tidak ditemukan.';
    END IF;

    v_avail := COALESCE(v_part.current_stock, 0) - COALESCE(v_part.stok_reservasi, 0);
    IF v_avail < p_qty THEN
      RAISE EXCEPTION 'Stok tersedia % tidak cukup untuk reservasi (tersedia: %, diminta: %).',
        v_part.part_code, v_avail, p_qty;
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext('rsv_code_gen'));
    SELECT COALESCE(MAX((regexp_match(reservation_code, '(\d+)$'))[1]::integer), 0) + 1
    INTO v_next_rsv
    FROM public.sparepart_reservations
    WHERE reservation_code ~ '^RSV-\d+$';
    v_rsv_code := 'RSV-' || lpad(v_next_rsv::text, 6, '0');

    UPDATE public.master_spareparts
    SET stok_reservasi = COALESCE(stok_reservasi, 0) + p_qty, updated_at = now()
    WHERE id = v_part.id;

    INSERT INTO public.sparepart_reservations (
      reservation_code,
      sparepart_id,
      qty,
      untuk,
      oleh_user_id,
      oleh_nama,
      status,
      keterangan
    ) VALUES (
      v_rsv_code,
      v_part.id,
      p_qty,
      trim(COALESCE(p_untuk, '')),
      v_user_id,
      v_user_name,
      'Aktif',
      trim(COALESCE(p_keterangan, ''))
    )
    RETURNING id INTO v_new_id;

    RETURN jsonb_build_object('id', v_new_id, 'reservation_code', v_rsv_code, 'status', 'Aktif');

  ELSIF p_action IN ('RELEASE', 'COMPLETE') THEN
    IF NOT public.is_gudang_approver() THEN
      RAISE EXCEPTION 'Akses ditolak: hanya Admin, Super Admin, atau Admin WH yang dapat melepas/menyelesaikan reservasi.';
    END IF;

    SELECT * INTO v_rsv FROM public.sparepart_reservations WHERE id = p_reservation_id FOR UPDATE;
    IF v_rsv.id IS NULL THEN
      RAISE EXCEPTION 'Data reservasi tidak ditemukan.';
    END IF;
    IF v_rsv.status <> 'Aktif' THEN
      RAISE EXCEPTION 'Reservasi % sudah berstatus %.', v_rsv.reservation_code, v_rsv.status;
    END IF;

    PERFORM 1 FROM public.master_spareparts WHERE id = v_rsv.sparepart_id FOR UPDATE;

    UPDATE public.master_spareparts
    SET stok_reservasi = GREATEST(0, COALESCE(stok_reservasi, 0) - v_rsv.qty), updated_at = now()
    WHERE id = v_rsv.sparepart_id;

    v_tx_id := NULL;
    IF p_action = 'COMPLETE' THEN
      v_tx_id := public.fn_deduct_sparepart_stock(
        p_sparepart_id := v_rsv.sparepart_id,
        p_qty := v_rsv.qty,
        p_work_order_id := NULL,
        p_doc_no := v_rsv.reservation_code,
        p_ref_id := v_rsv.reservation_code,
        p_area_mesin := v_rsv.untuk,
        p_oleh := v_rsv.oleh_nama,
        p_notes := format('Realisasi Reservasi %s: %s', v_rsv.reservation_code, COALESCE(NULLIF(trim(p_keterangan), ''), v_rsv.untuk)),
        p_user_id := v_user_id
      );
    END IF;

    UPDATE public.sparepart_reservations
    SET
      status = CASE WHEN p_action = 'COMPLETE' THEN 'Selesai' ELSE 'Dibatalkan' END,
      tgl_selesai = now(),
      tx_id = v_tx_id,
      keterangan = CASE WHEN trim(COALESCE(p_keterangan, '')) <> '' THEN trim(p_keterangan) ELSE keterangan END,
      updated_at = now()
    WHERE id = v_rsv.id;

    RETURN jsonb_build_object(
      'id', v_rsv.id,
      'status', CASE WHEN p_action = 'COMPLETE' THEN 'Selesai' ELSE 'Dibatalkan' END
    );
  ELSE
    RAISE EXCEPTION 'Aksi reservasi tidak valid: %', p_action;
  END IF;
END;
$$;

-- 6M. Finalisasi Stock Opname Atomik (`SOH-000001` / `OPN-YYYYMM-NNNN`)
CREATE OR REPLACE FUNCTION public.rpc_gudang_stock_opname(
  p_nama_audit text,
  p_tanggal_audit date DEFAULT NULL,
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
  v_tgl date := COALESCE(p_tanggal_audit, (now() AT TIME ZONE 'Asia/Jakarta')::date);
  v_ym text := to_char(v_tgl, 'YYYYMM');
  v_next_so integer;
  v_so_code text;
  v_doc_no text;
  v_so_id uuid;
  v_item record;
  v_part record;
  v_selisih numeric;
  v_status_sel text;
  v_harga numeric;
  v_nilai_sel numeric;
  v_tx_id uuid;
  v_mutasi_code text;
  v_total_checked integer := 0;
  v_cnt_kurang integer := 0;
  v_cnt_lebih integer := 0;
  v_cnt_sesuai integer := 0;
  v_total_nilai_sel numeric := 0;
  v_rincian jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.is_gudang_approver() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin, Super Admin, atau Admin WH yang dapat memfinalisasi Stock Opname.';
  END IF;

  IF trim(COALESCE(p_nama_audit, '')) = '' THEN
    RAISE EXCEPTION 'Nama sesi Stock Opname wajib diisi.';
  END IF;

  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Minimal 1 item wajib diperiksa dalam Stock Opname.';
  END IF;

  PERFORM public.fn_check_gudang_lock_date(v_tgl);

  v_user_id := public.get_current_app_user_id();
  SELECT full_name INTO v_user_name FROM public.users WHERE id = v_user_id;
  v_user_name := COALESCE(v_user_name, 'Auditor MTC');

  PERFORM pg_advisory_xact_lock(hashtext('soh_code_gen'));
  SELECT COALESCE(MAX((regexp_match(so_code, '(\d+)$'))[1]::integer), 0) + 1
  INTO v_next_so
  FROM public.stock_opnames
  WHERE so_code ~ '^SOH-\d+$';

  v_so_code := 'SOH-' || lpad(v_next_so::text, 6, '0');
  v_doc_no := format('OPN-%s-%s', v_ym, lpad(v_next_so::text, 4, '0'));

  INSERT INTO public.stock_opnames (
    so_code,
    doc_no,
    nama_audit,
    tanggal_audit,
    auditor_user_id,
    auditor_name,
    keterangan
  ) VALUES (
    v_so_code,
    v_doc_no,
    trim(p_nama_audit),
    v_tgl,
    v_user_id,
    v_user_name,
    trim(COALESCE(p_keterangan, ''))
  )
  RETURNING id INTO v_so_id;

  -- Lock & proses item secara unik dan terurut berdasarkan sparepart_id (bebas duplikat & bebas deadlock)
  FOR v_item IN
    SELECT DISTINCT ON ((elem ->> 'sparepart_id')::uuid)
      (elem ->> 'sparepart_id')::uuid AS sparepart_id,
      COALESCE((elem ->> 'qty_fisik')::numeric, 0) AS qty_fisik,
      trim(COALESCE(elem ->> 'catatan', '')) AS catatan
    FROM jsonb_array_elements(p_items) AS elem
    WHERE NULLIF(trim(COALESCE(elem ->> 'sparepart_id', '')), '') IS NOT NULL
    ORDER BY (elem ->> 'sparepart_id')::uuid
  LOOP
    IF v_item.qty_fisik < 0 THEN
      RAISE EXCEPTION 'Qty fisik hasil opname tidak boleh negatif.';
    END IF;

    SELECT id, part_code, part_name, unit, current_stock, unit_price, harga_valid, harga_po_terakhir
    INTO v_part
    FROM public.master_spareparts
    WHERE id = v_item.sparepart_id
    FOR UPDATE;

    IF v_part.id IS NULL THEN
      RAISE EXCEPTION 'Sparepart opname tidak ditemukan.';
    END IF;

    v_selisih := ROUND(v_item.qty_fisik - COALESCE(v_part.current_stock, 0), 2);
    v_status_sel := CASE
      WHEN v_selisih < 0 THEN 'Kurang'
      WHEN v_selisih > 0 THEN 'Lebih'
      ELSE 'Sesuai'
    END;

    v_harga := COALESCE(NULLIF(v_part.harga_valid, 0), NULLIF(v_part.unit_price, 0), v_part.harga_po_terakhir, 0);
    v_nilai_sel := ROUND(v_selisih * v_harga, 2);

    v_tx_id := NULL;
    IF v_selisih <> 0 THEN
      UPDATE public.master_spareparts
      SET
        current_stock = v_item.qty_fisik,
        tgl_update_stok = now(),
        updated_at = now()
      WHERE id = v_part.id;

      v_mutasi_code := public.fn_next_mov_code();
      INSERT INTO public.sparepart_transactions (
        id_mutasi,
        tanggal_transaksi,
        sparepart_id,
        tx_type,
        qty,
        masuk,
        keluar,
        doc_no,
        ref_id,
        oleh_penerima,
        notes,
        created_by
      ) VALUES (
        v_mutasi_code,
        v_tgl,
        v_part.id,
        'OPN',
        v_selisih,
        CASE WHEN v_selisih > 0 THEN v_selisih ELSE 0 END,
        CASE WHEN v_selisih < 0 THEN ABS(v_selisih) ELSE 0 END,
        v_doc_no,
        v_so_code,
        v_user_name,
        format('Stock Opname %s (%s -> %s)%s',
          v_so_code, v_part.current_stock, v_item.qty_fisik,
          CASE WHEN v_item.catatan <> '' THEN ' • ' || v_item.catatan ELSE '' END
        ),
        v_user_id
      )
      RETURNING id INTO v_tx_id;
    END IF;

    INSERT INTO public.stock_opname_items (
      opname_id,
      sparepart_id,
      part_code,
      part_name,
      unit,
      qty_sistem,
      qty_fisik,
      selisih,
      status_selisih,
      harga_satuan,
      nilai_selisih,
      tx_id,
      catatan
    ) VALUES (
      v_so_id,
      v_part.id,
      v_part.part_code,
      v_part.part_name,
      v_part.unit,
      COALESCE(v_part.current_stock, 0),
      v_item.qty_fisik,
      v_selisih,
      v_status_sel,
      v_harga,
      v_nilai_sel,
      v_tx_id,
      v_item.catatan
    );

    v_total_checked := v_total_checked + 1;
    IF v_status_sel = 'Kurang' THEN v_cnt_kurang := v_cnt_kurang + 1;
    ELSIF v_status_sel = 'Lebih' THEN v_cnt_lebih := v_cnt_lebih + 1;
    ELSE v_cnt_sesuai := v_cnt_sesuai + 1;
    END IF;
    v_total_nilai_sel := v_total_nilai_sel + v_nilai_sel;

    v_rincian := v_rincian || jsonb_build_array(
      jsonb_build_object(
        'part_code', v_part.part_code,
        'part_name', v_part.part_name,
        'qty_sistem', COALESCE(v_part.current_stock, 0),
        'qty_fisik', v_item.qty_fisik,
        'selisih', v_selisih,
        'status', v_status_sel
      )
    );
  END LOOP;

  UPDATE public.stock_opnames
  SET
    total_diperiksa = v_total_checked,
    jumlah_kurang = v_cnt_kurang,
    jumlah_lebih = v_cnt_lebih,
    jumlah_sesuai = v_cnt_sesuai,
    total_nilai_selisih = v_total_nilai_sel,
    rincian_json = v_rincian,
    updated_at = now()
  WHERE id = v_so_id;

  INSERT INTO public.notifications (
    target_audience, judul, pesan, tautan_modul, ref_id, tipe, created_by
  ) VALUES (
    '["super_admin","admin","admin_wh"]'::jsonb,
    format('Stock Opname Selesai • %s', v_doc_no),
    format('%s (%s item: %s sesuai, %s kurang, %s lebih).', trim(p_nama_audit), v_total_checked, v_cnt_sesuai, v_cnt_kurang, v_cnt_lebih),
    'gdk_stock',
    v_doc_no,
    CASE WHEN (v_cnt_kurang + v_cnt_lebih) > 0 THEN 'waspada' ELSE 'sukses' END,
    v_user_id
  );

  RETURN jsonb_build_object(
    'id', v_so_id,
    'so_code', v_so_code,
    'doc_no', v_doc_no,
    'total_diperiksa', v_total_checked,
    'jumlah_kurang', v_cnt_kurang,
    'jumlah_lebih', v_cnt_lebih,
    'jumlah_sesuai', v_cnt_sesuai
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 7. Row Level Security (RLS) & Trigger Audit Otomatis
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  t text;
  gudang_tables text[] := ARRAY[
    'purchase_requests',
    'purchase_request_items',
    'purchase_orders',
    'purchase_order_items',
    'receiving_orders',
    'receiving_order_items',
    'sparepart_reservations',
    'material_requests',
    'material_request_items',
    'stock_opnames',
    'stock_opname_items'
  ];
BEGIN
  FOREACH t IN ARRAY gudang_tables
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_select_authenticated', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.is_authenticated_active())',
      t || '_select_authenticated', t
    );

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_manage_approver', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (public.is_gudang_approver()) WITH CHECK (public.is_gudang_approver())',
      t || '_manage_approver', t
    );
  END LOOP;
END $$;

-- Hapus kebijakan INSERT langsung non-approver agar seluruh mutasi operasional (PR, Permintaan, Reservasi)
-- wajib melewati fungsi RPC SECURITY DEFINER tervalidasi (mencegah bypass status/lock/stok via REST langsung).
DROP POLICY IF EXISTS purchase_requests_insert_ops ON public.purchase_requests;
DROP POLICY IF EXISTS purchase_request_items_insert_ops ON public.purchase_request_items;
DROP POLICY IF EXISTS material_requests_insert_ops ON public.material_requests;
DROP POLICY IF EXISTS material_request_items_insert_ops ON public.material_request_items;
DROP POLICY IF EXISTS sparepart_reservations_insert_ops ON public.sparepart_reservations;

-- Trigger Audit Otomatis pada tabel transaksi kritikal Fase 4
DO $$
DECLARE
  t text;
  audit_tables text[] := ARRAY[
    'purchase_orders',
    'receiving_orders',
    'material_requests',
    'stock_opnames',
    'sparepart_transactions'
  ];
BEGIN
  FOREACH t IN ARRAY audit_tables
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', 'trg_audit_' || t, t);
    EXECUTE format(
      'CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.audit_row_changes()',
      'trg_audit_' || t, t
    );
  END LOOP;
END $$;

-- Grant akses schema, tabel, view, dan fungsi ke role authenticated
GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.purchase_requests,
  public.purchase_request_items,
  public.purchase_orders,
  public.purchase_order_items,
  public.receiving_orders,
  public.receiving_order_items,
  public.sparepart_reservations,
  public.material_requests,
  public.material_request_items,
  public.stock_opnames,
  public.stock_opname_items
TO authenticated;

GRANT SELECT ON
  public.v_ro_spending_by_jenis,
  public.v_vendor_part_price_matrix,
  public.v_vendor_price_ratings
TO authenticated;

GRANT EXECUTE ON FUNCTION
  public.get_current_app_user_id(),
  public.is_gudang_approver(),
  public.rpc_gudang_create_pr(date, text, text, jsonb),
  public.rpc_gudang_approve_pr(uuid, text, date),
  public.rpc_gudang_cancel_pr(uuid, text),
  public.rpc_gudang_create_po(text, date, date, uuid, text, boolean, numeric, text, date, text, jsonb),
  public.rpc_gudang_close_po(uuid, text),
  public.rpc_gudang_receive_ro(uuid, text, date, text, jsonb),
  public.rpc_gudang_correct_ro(uuid, numeric, text),
  public.rpc_gudang_create_material_request(date, text, text, uuid, text, text, uuid, text, text, integer, text, text, jsonb),
  public.rpc_gudang_approve_material_request(uuid, text, text, text, text),
  public.rpc_gudang_handover_request(uuid, text, text, text),
  public.rpc_gudang_update_dit_rit(uuid, text, date, text, date),
  public.rpc_gudang_reserve_stock(text, uuid, numeric, text, text, uuid),
  public.rpc_gudang_stock_opname(text, date, text, jsonb)
TO authenticated;

-- Aktifkan publikasi Supabase Realtime untuk sinkronisasi lintas tab & lintas user
DO $$
DECLARE
  t text;
  rt_tables text[] := ARRAY[
    'purchase_requests',
    'purchase_request_items',
    'purchase_orders',
    'purchase_order_items',
    'receiving_orders',
    'receiving_order_items',
    'sparepart_reservations',
    'material_requests',
    'material_request_items',
    'stock_opnames',
    'stock_opname_items'
  ];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH t IN ARRAY rt_tables
    LOOP
      BEGIN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
      EXCEPTION WHEN duplicate_object THEN
        NULL;
      END;
    END LOOP;
  END IF;
END $$;

COMMIT;
