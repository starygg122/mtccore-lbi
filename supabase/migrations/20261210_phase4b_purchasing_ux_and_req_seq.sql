-- ============================================================================
-- MTCCore LBI — FASE 4B: Penyempurnaan Pembelian Gudangku (PR / PO / RO)
-- 1. Penomoran REQ otomatis mengikuti nomor urut aktif (reclaim saat dihapus,
--    tetap terhitung sebagai data count saat sudah menjadi PR resmi).
-- 2. RPC Hapus PR (`rpc_gudang_delete_pr`) jika belum memiliki PO aktif.
-- 3. RO otomatis selalu menambah stok ke `master_spareparts` & mencatat mutasi
--    `MASUK_RO` di `sparepart_transactions` (serta auto-resolve sparepart via part_code).
-- Idempoten & aman dijalankan berulang di Supabase SQL Editor.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Kolom urutan internal `req_seq` pada `purchase_requests`
-- ----------------------------------------------------------------------------
ALTER TABLE public.purchase_requests
  ADD COLUMN IF NOT EXISTS req_seq integer,
  ADD COLUMN IF NOT EXISTS req_year integer;

UPDATE public.purchase_requests
SET
  req_year = COALESCE(req_year, EXTRACT(YEAR FROM tgl_pengajuan)::integer),
  req_seq = COALESCE(
    req_seq,
    NULLIF((regexp_match(req_code, '(\d+)$'))[1], '')::integer
  )
WHERE req_seq IS NULL OR req_year IS NULL;

CREATE INDEX IF NOT EXISTS idx_purchase_requests_year_seq
  ON public.purchase_requests (req_year, req_seq);

-- ----------------------------------------------------------------------------
-- 2. Perbarui `rpc_gudang_create_pr`:
--    - Hitung `req_seq` terkecil yang belum terpakai di tahun berjalan
--      (PR yang sudah jadi PR tetap menahan seq-nya sebagai data count;
--       PR yang dihapus otomatis mengembalikan nomor urut REQ-nya).
--    - Mendukung input `p_diajukan_oleh` manual & tanpa kewajiban harga estimasi.
-- ----------------------------------------------------------------------------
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
  v_submitter := COALESCE(NULLIF(trim(COALESCE(p_diajukan_oleh, '')), ''), v_user_name);

  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Minimal 1 baris barang wajib diisi pada Purchase Request.';
  END IF;

  -- Lock generator per tahun & cari nomor urut terkecil yang belum terpakai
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
    req_code,
    req_year,
    req_seq,
    tgl_pengajuan,
    diajukan_user_id,
    diajukan_oleh,
    proyek,
    keterangan,
    status
  ) VALUES (
    v_req_code,
    v_year_int,
    v_next_req,
    v_tgl,
    v_user_id,
    v_submitter,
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

    -- Harga estimasi di PR dihilangkan (default 0; harga diisi saat pembuatan PO)
    v_harga := GREATEST(0, COALESCE((v_item ->> 'harga_estimasi')::numeric, 0));
    v_part := NULL;

    IF NULLIF(trim(COALESCE(v_item ->> 'sparepart_id', '')), '') IS NOT NULL THEN
      SELECT id, id_item, part_code, kode_sku_accurate, part_name, jenis, unit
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
    format('Pengajuan PR Baru %s Menunggu Nomor PR', v_req_code),
    format('Diajukan oleh %s (%s baris barang).', v_submitter, v_count),
    'gdk_purchasing',
    v_req_code,
    'info',
    v_user_id
  );

  RETURN jsonb_build_object('id', v_pr_id, 'req_code', v_req_code, 'req_seq', v_next_req, 'item_count', v_count);
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. RPC Baru: Hapus PR (`rpc_gudang_delete_pr`) agar nomor urut REQ kembali tersedia
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_gudang_delete_pr(
  p_pr_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_pr record;
  v_has_po boolean;
BEGIN
  v_user_id := public.get_current_app_user_id();

  SELECT * INTO v_pr
  FROM public.purchase_requests
  WHERE id = p_pr_id
  FOR UPDATE;

  IF v_pr.id IS NULL THEN
    RAISE EXCEPTION 'Data PR tidak ditemukan.';
  END IF;

  -- Approver boleh hapus PR apa pun yang belum ber-PO; pemohon hanya boleh hapus PR miliknya yang masih Menunggu acc
  IF NOT public.is_gudang_approver() THEN
    IF NOT (public.is_operational_role() AND v_pr.diajukan_user_id = v_user_id AND v_pr.status = 'Menunggu acc') THEN
      RAISE EXCEPTION 'Akses ditolak: Anda hanya dapat menghapus pengajuan PR milik sendiri yang masih Menunggu Nomor PR.';
    END IF;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.purchase_request_items pri
    JOIN public.purchase_order_items poi ON poi.pr_item_id = pri.id
    WHERE pri.pr_id = p_pr_id
  ) INTO v_has_po;

  IF v_has_po THEN
    RAISE EXCEPTION 'PR % tidak dapat dihapus karena sudah terhubung dengan Purchase Order (PO).',
      COALESCE(NULLIF(v_pr.nomor_pr, ''), v_pr.req_code);
  END IF;

  -- Lepaskan referensi nomor PR di material_request_items jika berasal dari barang baru
  UPDATE public.material_request_items mri
  SET nomor_pr_dibuat = '', updated_at = now()
  FROM public.purchase_request_items pri
  WHERE pri.pr_id = p_pr_id
    AND pri.material_request_item_id = mri.id;

  DELETE FROM public.purchase_requests WHERE id = p_pr_id;

  RETURN jsonb_build_object(
    'deleted_id', p_pr_id,
    'req_code', v_pr.req_code,
    'nomor_pr', v_pr.nomor_pr
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. Perbarui `rpc_gudang_receive_ro`:
--    - Otomatis menambah stok ke `master_spareparts` & mencatat mutasi `MASUK_RO`
--      pada `sparepart_transactions` (penyesuaian stok otomatis tanpa terblokir tanggal cutoff).
--    - Auto-resolve `sparepart_id` via `part_code` bila item PO belum menautkan UUID sparepart.
-- ----------------------------------------------------------------------------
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
  v_resolved_part_id uuid;
  v_qty numeric;
  v_unit_eff numeric;
  v_nilai_ro numeric;
  v_tx_id uuid;
  v_mutasi_code text;
  v_all_received boolean;
  v_any_received boolean;
  v_received_lines integer := 0;
  v_stock_updated_lines integer := 0;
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

    -- Resolve sparepart_id langsung atau fallback berdasarkan part_code di Master Sparepart
    v_resolved_part_id := v_poi.sparepart_id;
    IF v_resolved_part_id IS NULL AND trim(COALESCE(v_poi.part_code, '')) <> '' THEN
      SELECT id INTO v_resolved_part_id
      FROM public.master_spareparts
      WHERE upper(trim(part_code)) = upper(trim(v_poi.part_code))
      LIMIT 1;
    END IF;

    v_tx_id := NULL;
    IF v_resolved_part_id IS NOT NULL THEN
      SELECT id, part_code, part_name, COALESCE(lacak_stok, true) AS lacak_stok
      INTO v_part
      FROM public.master_spareparts
      WHERE id = v_resolved_part_id
      FOR UPDATE;

      IF v_part.id IS NOT NULL AND v_part.lacak_stok THEN
        UPDATE public.master_spareparts
        SET
          current_stock = COALESCE(current_stock, 0) + v_qty,
          harga_po_terakhir = CASE WHEN v_unit_eff > 0 THEN v_unit_eff ELSE harga_po_terakhir END,
          harga_valid = CASE
            WHEN COALESCE(unit_price, 0) > 0 THEN unit_price
            WHEN v_unit_eff > 0 THEN v_unit_eff
            ELSE harga_valid
          END,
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
          format('Masuk RO %s (PO %s) • Penyesuaian stok otomatis +%s', v_nomor_ro, v_po.nomor_po, v_qty),
          v_user_id
        )
        RETURNING id INTO v_tx_id;

        v_stock_updated_lines := v_stock_updated_lines + 1;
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
      v_resolved_part_id,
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
      sparepart_id = COALESCE(sparepart_id, v_resolved_part_id),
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
    format('%s baris diterima (%s stok master bertambah otomatis) dari %s.', v_received_lines, v_stock_updated_lines, v_po.penyedia),
    'gdk_purchasing',
    v_nomor_ro,
    'sukses',
    v_user_id
  );

  RETURN jsonb_build_object(
    'id', v_ro_id,
    'nomor_ro', v_nomor_ro,
    'received_lines', v_received_lines,
    'stock_updated_lines', v_stock_updated_lines
  );
END;
$$;

-- Hapus overload lama 4-argumen `rpc_gudang_create_pr` agar pemanggilan RPC via PostgREST tidak ambigu
DROP FUNCTION IF EXISTS public.rpc_gudang_create_pr(date, text, text, jsonb);

GRANT EXECUTE ON FUNCTION
  public.rpc_gudang_create_pr(date, text, text, jsonb, text),
  public.rpc_gudang_delete_pr(uuid),
  public.rpc_gudang_receive_ro(uuid, text, date, text, jsonb)
TO authenticated;

COMMIT;
