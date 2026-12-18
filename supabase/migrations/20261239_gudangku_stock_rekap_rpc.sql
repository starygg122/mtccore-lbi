-- ============================================================================
-- Gudangku: RPC Rekapitulasi Persediaan Sparepart Maintenance per Periode
-- Menghitung Awal, Masuk, Keluar, Akhir, Minimal, Status, Tgl Update & Verifikasi
-- secara atomik/teragregasi di PostgreSQL (tanpa menarik ribuan baris ke klien).
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_sparepart_tx_part_tgl_type
  ON public.sparepart_transactions (sparepart_id, tanggal_transaksi, tx_type);

CREATE OR REPLACE FUNCTION public.rpc_gudang_stock_rekap(
  p_start_date date,
  p_end_date date
)
RETURNS TABLE (
  sparepart_id uuid,
  id_item text,
  part_code text,
  kode_sku_accurate text,
  part_name text,
  category text,
  jenis text,
  unit text,
  rack_location text,
  stok_awal numeric,
  stok_masuk numeric,
  stok_keluar numeric,
  stok_akhir numeric,
  min_stock numeric,
  stok_reservasi numeric,
  current_stock numeric,
  harga_valid numeric,
  lacak_stok boolean,
  status_stok text,
  tgl_update date,
  verifikasi text,
  tgl_verifikasi date
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_start date := COALESCE(p_start_date, date_trunc('month', (now() AT TIME ZONE 'Asia/Jakarta')::date)::date);
  v_end date := COALESCE(p_end_date, (now() AT TIME ZONE 'Asia/Jakarta')::date);
BEGIN
  IF NOT public.is_authenticated_active() THEN
    RAISE EXCEPTION 'Sesi tidak valid atau akun nonaktif.';
  END IF;

  IF v_end < v_start THEN
    RAISE EXCEPTION 'Tanggal akhir periode tidak boleh lebih kecil dari tanggal awal.';
  END IF;

  RETURN QUERY
  WITH tx_norm AS (
    SELECT
      st.sparepart_id,
      st.tanggal_transaksi,
      st.tx_type,
      CASE
        WHEN COALESCE(st.masuk, 0) > 0 THEN st.masuk
        WHEN COALESCE(st.keluar, 0) = 0 AND st.tx_type IN ('IN', 'MASUK_RO', 'SALDO_AWAL', 'RETUR')
          THEN ABS(COALESCE(st.qty, 0))
        WHEN COALESCE(st.keluar, 0) = 0 AND st.tx_type IN ('ADJUST', 'ADJ', 'OPN') AND COALESCE(st.qty, 0) > 0
          THEN st.qty
        ELSE 0::numeric
      END AS eff_masuk,
      CASE
        WHEN COALESCE(st.keluar, 0) > 0 THEN st.keluar
        WHEN COALESCE(st.masuk, 0) = 0 AND st.tx_type IN ('OUT', 'KELUAR')
          THEN ABS(COALESCE(st.qty, 0))
        WHEN COALESCE(st.masuk, 0) = 0 AND st.tx_type IN ('ADJUST', 'ADJ', 'OPN') AND COALESCE(st.qty, 0) < 0
          THEN ABS(st.qty)
        ELSE 0::numeric
      END AS eff_keluar
    FROM public.sparepart_transactions st
  ),
  tx_agg AS (
    SELECT
      tn.sparepart_id,
      COALESCE(SUM(tn.eff_masuk - tn.eff_keluar), 0) AS all_net,
      COALESCE(SUM(tn.eff_masuk - tn.eff_keluar) FILTER (WHERE tn.tanggal_transaksi < v_start), 0) AS net_before,
      COALESCE(
        SUM(tn.eff_masuk - tn.eff_keluar) FILTER (
          WHERE tn.tanggal_transaksi BETWEEN v_start AND v_end AND tn.tx_type = 'SALDO_AWAL'
        ),
        0
      ) AS saldo_awal_period,
      COALESCE(
        SUM(tn.eff_masuk) FILTER (
          WHERE tn.tanggal_transaksi BETWEEN v_start AND v_end AND tn.tx_type <> 'SALDO_AWAL'
        ),
        0
      ) AS masuk_period,
      COALESCE(
        SUM(tn.eff_keluar) FILTER (
          WHERE tn.tanggal_transaksi BETWEEN v_start AND v_end AND tn.tx_type <> 'SALDO_AWAL'
        ),
        0
      ) AS keluar_period,
      COUNT(*) FILTER (WHERE tn.tanggal_transaksi <= v_end) AS tx_count_upto_end,
      MAX(tn.tanggal_transaksi) FILTER (WHERE tn.tanggal_transaksi <= v_end) AS last_tx_date
    FROM tx_norm tn
    GROUP BY tn.sparepart_id
  ),
  opn_agg AS (
    SELECT
      soi.sparepart_id,
      COUNT(*) AS opn_count,
      MAX(so.tanggal_audit) AS last_opn_date
    FROM public.stock_opname_items soi
    JOIN public.stock_opnames so ON so.id = soi.opname_id
    WHERE so.tanggal_audit <= v_end
    GROUP BY soi.sparepart_id
  ),
  calc AS (
    SELECT
      ms.id AS sparepart_id,
      COALESCE(ms.id_item, '') AS id_item,
      ms.part_code,
      COALESCE(ms.kode_sku_accurate, '') AS kode_sku_accurate,
      ms.part_name,
      COALESCE(ms.category, 'Umum') AS category,
      COALESCE(ms.jenis, 'Sparepart') AS jenis,
      COALESCE(ms.unit, 'pcs') AS unit,
      COALESCE(ms.rack_location, '') AS rack_location,
      ROUND(
        (COALESCE(ms.current_stock, 0) - COALESCE(ta.all_net, 0))
        + COALESCE(ta.net_before, 0)
        + COALESCE(ta.saldo_awal_period, 0),
        2
      ) AS stok_awal,
      ROUND(COALESCE(ta.masuk_period, 0), 2) AS stok_masuk,
      ROUND(COALESCE(ta.keluar_period, 0), 2) AS stok_keluar,
      ROUND(
        (COALESCE(ms.current_stock, 0) - COALESCE(ta.all_net, 0))
        + COALESCE(ta.net_before, 0)
        + COALESCE(ta.saldo_awal_period, 0)
        + COALESCE(ta.masuk_period, 0)
        - COALESCE(ta.keluar_period, 0),
        2
      ) AS stok_akhir,
      ROUND(COALESCE(ms.min_stock, 0), 2) AS min_stock,
      ROUND(COALESCE(ms.stok_reservasi, 0), 2) AS stok_reservasi,
      ROUND(COALESCE(ms.current_stock, 0), 2) AS current_stock,
      COALESCE(NULLIF(ms.harga_valid, 0), NULLIF(ms.unit_price, 0), ms.harga_po_terakhir, 0) AS harga_valid,
      COALESCE(ms.lacak_stok, true) AS lacak_stok,
      COALESCE(ta.tx_count_upto_end, 0) + COALESCE(oa.opn_count, 0) AS tx_count_upto_end,
      ms.tgl_update_stok,
      CASE
        WHEN GREATEST(
          COALESCE(ta.last_tx_date, '-infinity'::date),
          COALESCE(oa.last_opn_date, '-infinity'::date),
          CASE
            WHEN ms.tgl_update_stok IS NOT NULL
              AND (ms.tgl_update_stok AT TIME ZONE 'Asia/Jakarta')::date <= v_end
              THEN (ms.tgl_update_stok AT TIME ZONE 'Asia/Jakarta')::date
            ELSE '-infinity'::date
          END
        ) > '-infinity'::date
        THEN GREATEST(
          COALESCE(ta.last_tx_date, '-infinity'::date),
          COALESCE(oa.last_opn_date, '-infinity'::date),
          CASE
            WHEN ms.tgl_update_stok IS NOT NULL
              AND (ms.tgl_update_stok AT TIME ZONE 'Asia/Jakarta')::date <= v_end
              THEN (ms.tgl_update_stok AT TIME ZONE 'Asia/Jakarta')::date
            ELSE '-infinity'::date
          END
        )
        ELSE NULL::date
      END AS tgl_update,
      COALESCE(NULLIF(trim(ms.verifikasi), ''), 'Belum') AS verifikasi,
      ms.tgl_verifikasi
    FROM public.master_spareparts ms
    LEFT JOIN tx_agg ta ON ta.sparepart_id = ms.id
    LEFT JOIN opn_agg oa ON oa.sparepart_id = ms.id
    WHERE COALESCE(ms.status, 'Aktif') = 'Aktif'
  )
  SELECT
    c.sparepart_id,
    c.id_item,
    c.part_code,
    c.kode_sku_accurate,
    c.part_name,
    c.category,
    c.jenis,
    c.unit,
    c.rack_location,
    c.stok_awal,
    c.stok_masuk,
    c.stok_keluar,
    c.stok_akhir,
    c.min_stock,
    c.stok_reservasi,
    c.current_stock,
    c.harga_valid,
    c.lacak_stok,
    CASE
      WHEN c.tx_count_upto_end = 0
        AND c.tgl_update_stok IS NULL
        AND c.stok_akhir = 0
        AND c.current_stock = 0
        AND c.verifikasi <> 'Terverifikasi'
        THEN 'Belum dihitung'
      WHEN c.stok_akhir <= 0 THEN 'Habis'
      WHEN c.min_stock > 0 AND c.stok_akhir <= c.min_stock THEN 'Menipis'
      ELSE 'Aman'
    END AS status_stok,
    c.tgl_update,
    c.verifikasi,
    c.tgl_verifikasi
  FROM calc c
  ORDER BY c.part_code ASC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_gudang_stock_rekap(date, date) TO authenticated;
