-- ============================================================================
-- MTCCore LBI — FASE 4C: Aturan Split PO / Multi-PO dari Satu PR
-- 1. Relasi eksplisit one-to-many `purchase_orders.pr_id -> purchase_requests(id)`
--    (mendukung 1 PR -> banyak PO & RO) di samping `purchase_order_items.pr_item_id`.
-- 2. Penguncian server-side identitas barang PR pada `rpc_gudang_create_po`:
--    saat baris merujuk `pr_item_id`, `nama_barang`, `sparepart_id`, `part_code`,
--    `id_item`, `jenis`, dan `satuan` WAJIB mengikuti `purchase_request_items`
--    (tidak dapat dimanipulasi dari klien).
-- 3. Kalkulasi ulang status PR otomatis (`Menunggu PO` [Open] -> `Sebagian PO`
--    [Partial PO] -> `Selesai PO` [Full PO]) berdasarkan sisa item yang belum ter-cover PO.
-- Idempoten & aman dijalankan berulang di Supabase SQL Editor.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Tambahkan FK one-to-many `pr_id` pada `public.purchase_orders`
-- ----------------------------------------------------------------------------
ALTER TABLE public.purchase_orders
  ADD COLUMN IF NOT EXISTS pr_id uuid REFERENCES public.purchase_requests(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_purchase_orders_pr_id
  ON public.purchase_orders (pr_id)
  WHERE pr_id IS NOT NULL;

-- Backfill `pr_id` pada PO existing dari relasi `purchase_order_items -> purchase_request_items`
UPDATE public.purchase_orders po
SET pr_id = sub.pr_id
FROM (
  SELECT poi.po_id, MIN(pri.pr_id::text)::uuid AS pr_id
  FROM public.purchase_order_items poi
  JOIN public.purchase_request_items pri ON pri.id = poi.pr_item_id
  GROUP BY poi.po_id
) sub
WHERE po.id = sub.po_id
  AND po.pr_id IS NULL;

-- ----------------------------------------------------------------------------
-- 2. Perbarui `rpc_gudang_create_po` dengan penguncian identitas item PR server-side
--    dan dukungan penuh Split PO / Multi-PO (1 PR -> Banyak PO & RO)
-- ----------------------------------------------------------------------------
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
  v_locked_part_id uuid;
  v_locked_id_item text;
  v_locked_part_code text;
  v_locked_nama text;
  v_locked_jenis text;
  v_locked_satuan text;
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
        RAISE EXCEPTION 'Qty PO (%) melebihi sisa qty PR % (sisa belum PO: %).',
          v_qty, v_pr_item.pr_line_code, (v_pr_item.qty - v_pr_item.qty_po);
      END IF;

      SELECT * INTO v_pr_hdr FROM public.purchase_requests WHERE id = v_pr_item.pr_id;
      v_durasi_pr_po := GREATEST(0, (v_tgl_po - COALESCE(v_pr_hdr.tgl_pr_acc, v_pr_hdr.tgl_pengajuan)));

      IF v_primary_pr_id IS NULL THEN
        v_primary_pr_id := v_pr_item.pr_id;
      END IF;

      -- Update progres qty_po baris PR secara atomik (mendukung Split PO / Multi-PO)
      UPDATE public.purchase_request_items
      SET
        qty_po = qty_po + v_qty,
        status = CASE WHEN (qty_po + v_qty) >= qty THEN 'Selesai PO' ELSE 'Sebagian PO' END,
        updated_at = now()
      WHERE id = v_pr_item.id;

      IF NOT (v_pr_item.pr_id = ANY(v_pr_ids)) THEN
        v_pr_ids := array_append(v_pr_ids, v_pr_item.pr_id);
      END IF;

      -- KUNCI SERVER-SIDE: identitas barang yang ditarik dari PR wajib 100% mengikuti PR yang disetujui
      v_locked_part_id := v_pr_item.sparepart_id;
      v_locked_id_item := COALESCE(v_pr_item.id_item, '');
      v_locked_part_code := COALESCE(v_pr_item.part_code, '');
      v_locked_nama := v_pr_item.nama_barang;
      v_locked_jenis := v_pr_item.jenis;
      v_locked_satuan := COALESCE(NULLIF(trim(v_pr_item.satuan), ''), 'pcs');
    ELSE
      v_locked_part_id := NULLIF(trim(COALESCE(v_item ->> 'sparepart_id', '')), '')::uuid;
      IF v_locked_part_id IS NOT NULL THEN
        SELECT id, id_item, part_code, part_name, jenis, unit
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
      v_locked_satuan := COALESCE(NULLIF(trim(COALESCE(v_item ->> 'satuan', '')), ''), v_part.unit, 'pcs');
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
      COALESCE(NULLIF(v_pr_hdr.nomor_pr, ''), v_pr_hdr.req_code, trim(COALESCE(v_item ->> 'nomor_pr', ''))),
      v_locked_part_id,
      v_locked_id_item,
      v_locked_part_code,
      v_locked_nama,
      v_locked_jenis,
      v_locked_satuan,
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
    IF v_locked_part_id IS NOT NULL AND v_harga > 0 THEN
      UPDATE public.master_spareparts
      SET
        harga_po_terakhir = ROUND(v_line_tot / v_qty, 2),
        harga_valid = CASE WHEN COALESCE(unit_price, 0) > 0 THEN unit_price ELSE ROUND(v_line_tot / v_qty, 2) END,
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

  -- Sinkronkan status header PR otomatis (Open [Menunggu PO] -> Partial PO [Sebagian PO] -> Full PO [Selesai PO])
  FOREACH v_pr_loop IN ARRAY v_pr_ids
  LOOP
    SELECT
      bool_and(qty_po >= qty OR batal = true),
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

  RETURN jsonb_build_object('id', v_po_id, 'pr_id', v_primary_pr_id, 'nomor_po', v_no_po, 'total', v_sum_tot);
END;
$$;

GRANT EXECUTE ON FUNCTION
  public.rpc_gudang_create_po(text, date, date, uuid, text, boolean, numeric, text, date, text, jsonb)
TO authenticated;

COMMIT;
