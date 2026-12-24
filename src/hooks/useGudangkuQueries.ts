import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';

const DEFAULT_STALE_TIME = 1000 * 60 * 5;

export type GudangJenis = 'Sparepart' | 'Consumable' | 'Tool' | 'Jasa' | 'Project';

export interface RoSpendingByJenis {
  tahun: number;
  periode_bulan: string;
  jenis: GudangJenis;
  jumlah_baris_ro: number;
  jumlah_dokumen_ro: number;
  total_qty_diterima: number;
  total_nilai_ro: number;
  tgl_ro_terakhir: string | null;
}

export interface VendorPriceRating {
  vendor_id: string | null;
  vendor_code: string;
  nama_vendor: string;
  jumlah_part: number;
  jumlah_part_terbanding: number;
  total_po_baris: number;
  total_nilai_po: number;
  avg_deviasi_persen: number;
  max_deviasi_persen: number;
  avg_selisih_rupiah: number;
  avg_lead_days: number | null;
  last_po_date: string | null;
  rating_kemahalan: number;
  kategori_harga: 'Termurah' | 'Kompetitif' | 'Di Atas Rata-Rata' | 'Termahal';
}

export interface VendorPartPriceRow {
  part_key: string;
  sparepart_id: string | null;
  part_code: string;
  nama_barang: string;
  satuan: string;
  jenis: string;
  vendor_id: string | null;
  vendor_code: string;
  nama_vendor: string;
  jumlah_po: number;
  total_qty: number;
  total_nilai_po: number;
  avg_unit_price_vendor: number;
  min_unit_price_vendor: number;
  max_unit_price_vendor: number;
  vendor_count: number;
  part_avg_unit_price: number;
  part_min_unit_price: number;
  part_max_unit_price: number;
  selisih_harga_unit: number;
  deviasi_persen: number;
  avg_lead_days: number | null;
  last_po_date: string | null;
}

export interface PurchaseRequestItem {
  id: string;
  pr_id: string;
  pr_line_code: string;
  sparepart_id: string | null;
  id_item: string;
  part_code: string;
  kode_sku_accurate: string;
  nama_barang: string;
  jenis: GudangJenis;
  tipe_item: string;
  proyek: string;
  mesin: string;
  qty: number;
  qty_po: number;
  satuan: string;
  uom_id?: string | null;
  conversion_factor?: number;
  qty_base?: number;
  harga_estimasi: number;
  total_estimasi: number;
  keterangan: string;
  status: 'Menunggu acc' | 'Menunggu PO' | 'Sebagian PO' | 'Selesai PO' | 'Dibatalkan';
  batal: boolean;
  alasan_batal: string;
  material_request_item_id: string | null;
}

export interface PurchaseRequest {
  id: string;
  req_code: string;
  tgl_pengajuan: string;
  diajukan_user_id: string | null;
  diajukan_oleh: string;
  nomor_pr: string;
  tgl_pr_acc: string | null;
  approved_by_name: string;
  proyek: string;
  keterangan: string;
  status: 'Menunggu acc' | 'Menunggu PO' | 'Sebagian PO' | 'Selesai PO' | 'Dibatalkan';
  batal: boolean;
  alasan_batal: string;
  created_at: string;
  items: PurchaseRequestItem[];
}

export interface PurchaseOrderItem {
  id: string;
  po_id: string;
  po_line_code: string;
  pr_item_id: string | null;
  nomor_pr: string;
  sparepart_id: string | null;
  id_item: string;
  part_code: string;
  nama_barang: string;
  jenis: GudangJenis;
  satuan: string;
  uom_id?: string | null;
  conversion_factor?: number;
  qty_base?: number;
  qty: number;
  harga_satuan: number;
  diskon: number;
  ppn_enabled: boolean;
  ppn_pct: number;
  subtotal: number;
  nilai_ppn: number;
  total: number;
  lacak_terima: boolean;
  ditutup: boolean;
  alasan_tutup: string;
  qty_diterima: number;
  sisa_qty: number;
  status_terima: 'Belum diterima' | 'Sebagian' | 'Diterima' | 'Ditutup';
  durasi_pr_ke_po: number | null;
  durasi_po_ke_ro: number | null;
  pr_item?: { tipe_item?: string; proyek?: string; mesin?: string } | null;
}

export interface PurchaseOrder {
  id: string;
  pr_id?: string | null;
  nomor_po: string;
  tgl_po: string;
  est_tiba: string | null;
  vendor_id: string | null;
  penyedia: string;
  ppn_enabled: boolean;
  ppn_pct: number;
  subtotal: number;
  nilai_ppn: number;
  total: number;
  nomor_pa: string;
  tgl_pa: string | null;
  status: 'Belum diterima' | 'Sebagian' | 'Diterima' | 'Ditutup';
  ditutup: boolean;
  alasan_tutup: string;
  keterangan: string;
  created_by_name: string;
  created_at: string;
  items: PurchaseOrderItem[];
}

export interface ReceivingOrderItem {
  id: string;
  ro_id: string;
  ro_line_code: string;
  po_item_id: string;
  sparepart_id: string | null;
  id_item: string;
  part_code: string;
  nama_barang: string;
  jenis: GudangJenis;
  satuan: string;
  uom_id?: string | null;
  conversion_factor?: number;
  qty_base?: number;
  qty_diterima: number;
  harga_satuan_efektif: number;
  nilai_ro: number;
  keterangan: string;
  tx_id: string | null;
  is_corrected: boolean;
  corrected_reason: string;
}

export interface ReceivingOrder {
  id: string;
  nomor_ro: string;
  po_id: string;
  nomor_po: string;
  tgl_ro: string;
  keterangan: string;
  diterima_oleh_name: string;
  created_at: string;
  items: ReceivingOrderItem[];
}

export interface SparepartTransaction {
  id: string;
  id_mutasi: string | null;
  tanggal_transaksi: string;
  sparepart_id: string;
  work_order_id: string | null;
  tx_type: string;
  qty: number;
  masuk: number;
  keluar: number;
  uom_id?: string | null;
  input_unit?: string;
  input_qty?: number;
  conversion_factor?: number;
  doc_no: string;
  ref_id: string;
  area_mesin: string;
  oleh_penerima: string;
  notes: string;
  nomor_dit: string;
  tgl_dit: string | null;
  nomor_rit: string;
  tgl_rit: string | null;
  dit_oleh: string;
  rit_oleh: string;
  created_at: string;
  master_spareparts?: {
    part_code: string;
    id_item?: string | null;
    kode_sku_accurate?: string | null;
    part_name: string;
    unit: string;
    category: string;
    jenis?: string;
    unit_price: number;
    harga_valid?: number;
  };
}

export interface SparepartReservation {
  id: string;
  reservation_code: string;
  tanggal: string;
  sparepart_id: string;
  qty: number;
  untuk: string;
  oleh_nama: string;
  status: 'Aktif' | 'Selesai' | 'Dibatalkan';
  tgl_selesai: string | null;
  keterangan: string;
  created_at: string;
  master_spareparts?: {
    part_code: string;
    part_name: string;
    unit: string;
    current_stock: number;
    stok_reservasi?: number;
  };
}

export interface MaterialRequestItem {
  id: string;
  request_id: string;
  req_line_code: string;
  sparepart_id: string | null;
  id_item: string;
  part_code: string;
  nama_barang: string;
  satuan: string;
  uom_id?: string | null;
  conversion_factor?: number;
  qty_base?: number;
  qty: number;
  keterangan: string;
  barang_baru: boolean;
  nomor_pr_dibuat: string;
  nomor_dit: string;
  tgl_dit: string | null;
  nomor_rit: string;
  tgl_rit: string | null;
  dit_oleh: string;
  rit_oleh: string;
  status_dit_rit: 'Belum DIT' | 'Menunggu RIT' | 'Selesai' | 'Menunggu PR';
  tx_id: string | null;
}

export interface MaterialRequest {
  id: string;
  req_code: string;
  nomor_permintaan: string;
  tanggal: string;
  area_departemen: string;
  prioritas: 'Low' | 'Normal' | 'High' | 'Urgent';
  technician_id: string | null;
  nama_teknisi: string;
  akun_pemohon_name: string;
  no_wo_mesin: string;
  asset_id: string | null;
  keterangan_tujuan: string;
  divisi_pengambil: string;
  shift: number;
  status: 'Diajukan' | 'Disetujui' | 'Diserahkan' | 'Ditolak' | 'Dibatalkan';
  ttd_pemohon_url: string;
  persetujuan_oleh_name: string;
  tgl_persetujuan: string | null;
  ttd_persetujuan_url: string;
  alasan_tolak_batal: string;
  diserahkan_oleh_name: string;
  tgl_diserahkan: string | null;
  ttd_penyerahan_url: string;
  riwayat: Array<{ waktu: string; aksi: string; oleh: string; catatan?: string }>;
  created_at: string;
  items: MaterialRequestItem[];
}

export interface StockOpnameItem {
  id: string;
  opname_id: string;
  sparepart_id: string;
  part_code: string;
  part_name: string;
  unit: string;
  qty_sistem: number;
  qty_fisik: number;
  selisih: number;
  status_selisih: 'Sesuai' | 'Kurang' | 'Lebih';
  harga_satuan: number;
  nilai_selisih: number;
  catatan: string;
}

export interface StockOpname {
  id: string;
  so_code: string;
  doc_no: string;
  nama_audit: string;
  tanggal_audit: string;
  auditor_name: string;
  total_diperiksa: number;
  jumlah_kurang: number;
  jumlah_lebih: number;
  jumlah_sesuai: number;
  total_nilai_selisih: number;
  keterangan: string;
  created_at: string;
  items?: StockOpnameItem[];
}

function pickSingle<T>(val: T | T[] | null | undefined): T | undefined {
  if (!val) return undefined;
  return Array.isArray(val) ? val[0] : val;
}

function invalidateAllGudang(qc: ReturnType<typeof useQueryClient>) {
  const keys = [
    'spareparts',
    'gudang_stock_rekap',
    'gudang_ro_spending',
    'gudang_vendor_ratings',
    'gudang_vendor_matrix',
    'gudang_pr',
    'gudang_po',
    'gudang_ro',
    'gudang_tx',
    'gudang_reservations',
    'gudang_requests',
    'gudang_opnames',
    'notifications',
  ];
  keys.forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
}

// ============================================================================
// 1. ANALITIK RINGKASAN: BELANJA RO PER JENIS & RATING HARGA VENDOR
// ============================================================================
export function useRoSpendingByJenis() {
  return useQuery({
    queryKey: ['gudang_ro_spending'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('v_ro_spending_by_jenis')
        .select('*')
        .order('periode_bulan', { ascending: false })
        .limit(300);
      if (error) throw error;
      return (data || []) as RoSpendingByJenis[];
    },
  });
}

export function useVendorPriceRatings() {
  return useQuery({
    queryKey: ['gudang_vendor_ratings'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('v_vendor_price_ratings')
        .select('*')
        .limit(300);
      if (error) throw error;
      return (data || []) as VendorPriceRating[];
    },
  });
}

export function useVendorPartPriceMatrix() {
  return useQuery({
    queryKey: ['gudang_vendor_matrix'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('v_vendor_part_price_matrix')
        .select('*')
        .order('deviasi_persen', { ascending: false })
        .limit(1000);
      if (error) throw error;
      return (data || []) as VendorPartPriceRow[];
    },
  });
}

// ============================================================================
// 2. PEMBELIAN: PR, PO, RO
// ============================================================================
export function usePurchaseRequests(limit = 300) {
  return useQuery({
    queryKey: ['gudang_pr', limit],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('purchase_requests')
        .select(`
          id, req_code, tgl_pengajuan, diajukan_user_id, diajukan_oleh, nomor_pr,
          tgl_pr_acc, approved_by_name, proyek, keterangan, status, batal, alasan_batal, created_at,
          items:purchase_request_items (
            id, pr_id, pr_line_code, sparepart_id, id_item, part_code, kode_sku_accurate,
            nama_barang, jenis, tipe_item, proyek, mesin, qty, qty_po, satuan, uom_id, conversion_factor, qty_base,
            harga_estimasi, total_estimasi, keterangan, status, batal, alasan_batal, material_request_item_id
          )
        `)
        .order('tgl_pengajuan', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error) throw error;
      return ((data || []) as unknown as PurchaseRequest[]).map((r) => ({
        ...r,
        items: Array.isArray(r.items) ? r.items : [],
      }));
    },
  });
}

export function useCreatePR() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      tgl_pengajuan?: string;
      diajukan_oleh?: string;
      proyek?: string;
      keterangan?: string;
      items: Array<{
        sparepart_id?: string | null;
        part_code?: string;
        nama_barang: string;
        jenis: GudangJenis;
        tipe_item?: string;
        proyek?: string;
        asset_id?: string | null;
        mesin?: string;
        qty: number;
        satuan: string;
        uom_id?: string | null;
        harga_estimasi?: number;
        keterangan?: string;
        material_request_item_id?: string | null;
      }>;
    }) => {
      const { data, error } = await supabase.rpc('rpc_gudang_create_pr', {
        p_tgl_pengajuan: payload.tgl_pengajuan || null,
        p_proyek: payload.proyek || '',
        p_keterangan: payload.keterangan || '',
        p_items: payload.items.map((it) => ({
          ...it,
          harga_estimasi: it.harga_estimasi ?? 0,
        })),
        p_diajukan_oleh: payload.diajukan_oleh || '',
      });
      if (error) throw error;
      return data as { id: string; req_code: string; req_seq?: number; item_count: number };
    },
    onSuccess: () => invalidateAllGudang(qc),
  });
}

export function useDeletePR() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (pr_id: string) => {
      const { data, error } = await supabase.rpc('rpc_gudang_delete_pr', {
        p_pr_id: pr_id,
      });
      if (error) throw error;
      return data as { deleted_id: string; req_code: string; nomor_pr: string };
    },
    onSuccess: () => invalidateAllGudang(qc),
  });
}

export function useApprovePR() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { pr_id: string; nomor_pr: string; tgl_pr_acc?: string }) => {
      const { data, error } = await supabase.rpc('rpc_gudang_approve_pr', {
        p_pr_id: payload.pr_id,
        p_nomor_pr: payload.nomor_pr,
        p_tgl_pr_acc: payload.tgl_pr_acc || null,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => invalidateAllGudang(qc),
  });
}

export function useCancelPR() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { pr_id: string; alasan_batal: string }) => {
      const { data, error } = await supabase.rpc('rpc_gudang_cancel_pr', {
        p_pr_id: payload.pr_id,
        p_alasan_batal: payload.alasan_batal,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => invalidateAllGudang(qc),
  });
}

export function usePurchaseOrders(limit = 1000) {
  return useQuery({
    queryKey: ['gudang_po', limit],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('purchase_orders')
        .select(`
          id, pr_id, nomor_po, tgl_po, est_tiba, vendor_id, penyedia, ppn_enabled, ppn_pct,
          subtotal, nilai_ppn, total, nomor_pa, tgl_pa, status, ditutup, alasan_tutup,
          keterangan, created_by_name, created_at,
          items:purchase_order_items (
            id, po_id, po_line_code, pr_item_id, nomor_pr, sparepart_id, id_item, part_code,
            nama_barang, jenis, satuan, uom_id, conversion_factor, qty_base, qty, harga_satuan, diskon, ppn_enabled, ppn_pct,
            subtotal, nilai_ppn, total, lacak_terima, ditutup, alasan_tutup,
            qty_diterima, sisa_qty, status_terima, durasi_pr_ke_po, durasi_po_ke_ro,
            pr_item:purchase_request_items ( tipe_item, proyek, mesin )
          )
        `)
        .order('tgl_po', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error) throw error;
      return ((data || []) as unknown as PurchaseOrder[]).map((r) => ({
        ...r,
        items: Array.isArray(r.items)
          ? r.items.map((it) => ({
              ...it,
              pr_item: pickSingle(
                it.pr_item as
                  | { tipe_item?: string; proyek?: string; mesin?: string }
                  | { tipe_item?: string; proyek?: string; mesin?: string }[]
                  | null
              ) || null,
            }))
          : [],
      }));
    },
  });
}

export function useCreatePO() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      nomor_po: string;
      tgl_po?: string;
      est_tiba?: string | null;
      vendor_id?: string | null;
      penyedia?: string;
      ppn_enabled: boolean;
      ppn_pct: number;
      nomor_pa?: string;
      tgl_pa?: string | null;
      keterangan?: string;
      items: Array<{
        pr_item_id?: string | null;
        nomor_pr?: string;
        sparepart_id?: string | null;
        part_code?: string;
        nama_barang: string;
        jenis: GudangJenis;
        satuan: string;
        uom_id?: string | null;
        qty: number;
        harga_satuan: number;
        diskon: number;
        lacak_terima?: boolean;
      }>;
    }) => {
      const { data, error } = await supabase.rpc('rpc_gudang_create_po', {
        p_nomor_po: payload.nomor_po,
        p_tgl_po: payload.tgl_po || null,
        p_est_tiba: payload.est_tiba || null,
        p_vendor_id: payload.vendor_id || null,
        p_penyedia: payload.penyedia || '',
        p_ppn_enabled: payload.ppn_enabled,
        p_ppn_pct: payload.ppn_pct,
        p_nomor_pa: payload.nomor_pa || '',
        p_tgl_pa: payload.tgl_pa || null,
        p_keterangan: payload.keterangan || '',
        p_items: payload.items,
      });
      if (error) throw error;
      return data as { id: string; nomor_po: string; total: number };
    },
    onSuccess: () => invalidateAllGudang(qc),
  });
}

export function useClosePO() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { po_id: string; alasan_tutup: string }) => {
      const { data, error } = await supabase.rpc('rpc_gudang_close_po', {
        p_po_id: payload.po_id,
        p_alasan_tutup: payload.alasan_tutup,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => invalidateAllGudang(qc),
  });
}

export function useReceivingOrders(limit = 1000) {
  return useQuery({
    queryKey: ['gudang_ro', limit],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('receiving_orders')
        .select(`
          id, nomor_ro, po_id, nomor_po, tgl_ro, keterangan, diterima_oleh_name, created_at,
          items:receiving_order_items (
            id, ro_id, ro_line_code, po_item_id, sparepart_id, id_item, part_code,
            nama_barang, jenis, satuan, uom_id, conversion_factor, qty_base, qty_diterima, harga_satuan_efektif, nilai_ro,
            keterangan, tx_id, is_corrected, corrected_reason
          )
        `)
        .order('tgl_ro', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error) throw error;
      return ((data || []) as unknown as ReceivingOrder[]).map((r) => ({
        ...r,
        items: Array.isArray(r.items) ? r.items : [],
      }));
    },
  });
}

export function useReceiveRO() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      po_id: string;
      nomor_ro?: string;
      tgl_ro?: string;
      keterangan?: string;
      items: Array<{
        po_item_id: string;
        qty_diterima: number;
        satuan?: string;
        uom_id?: string | null;
        keterangan?: string;
      }>;
    }) => {
      const { data, error } = await supabase.rpc('rpc_gudang_receive_ro', {
        p_po_id: payload.po_id,
        p_nomor_ro: payload.nomor_ro || '',
        p_tgl_ro: payload.tgl_ro || null,
        p_keterangan: payload.keterangan || '',
        p_items: payload.items,
      });
      if (error) throw error;
      return data as { id: string; nomor_ro: string; received_lines: number; stock_updated_lines?: number };
    },
    onSuccess: () => invalidateAllGudang(qc),
  });
}

export function useCorrectRO() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { ro_item_id: string; new_qty: number; alasan: string }) => {
      const { data, error } = await supabase.rpc('rpc_gudang_correct_ro', {
        p_ro_item_id: payload.ro_item_id,
        p_new_qty: payload.new_qty,
        p_alasan: payload.alasan,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => invalidateAllGudang(qc),
  });
}

// ============================================================================
// 3. PERMINTAAN BARANG & DIT / RIT
// ============================================================================
export function useMaterialRequests(limit = 300) {
  return useQuery({
    queryKey: ['gudang_requests', limit],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('material_requests')
        .select(`
          id, req_code, nomor_permintaan, tanggal, area_departemen, prioritas,
          technician_id, nama_teknisi, akun_pemohon_name, no_wo_mesin, asset_id,
          keterangan_tujuan, divisi_pengambil, shift, status,
          ttd_pemohon_url, persetujuan_oleh_name, tgl_persetujuan, ttd_persetujuan_url,
          alasan_tolak_batal, diserahkan_oleh_name, tgl_diserahkan, ttd_penyerahan_url,
          riwayat, created_at,
          items:material_request_items (
            id, request_id, req_line_code, sparepart_id, id_item, part_code, nama_barang,
            satuan, uom_id, conversion_factor, qty_base, qty, keterangan, barang_baru, nomor_pr_dibuat, nomor_dit, tgl_dit,
            nomor_rit, tgl_rit, dit_oleh, rit_oleh, status_dit_rit, tx_id
          )
        `)
        .order('tanggal', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error) throw error;
      return ((data || []) as unknown as MaterialRequest[]).map((r) => ({
        ...r,
        riwayat: Array.isArray(r.riwayat) ? r.riwayat : [],
        items: Array.isArray(r.items) ? r.items : [],
      }));
    },
  });
}

export function useCreateMaterialRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      tanggal?: string;
      area_departemen: string;
      prioritas: 'Low' | 'Normal' | 'High' | 'Urgent';
      technician_id?: string | null;
      nama_teknisi: string;
      no_wo_mesin?: string;
      asset_id?: string | null;
      keterangan_tujuan?: string;
      divisi_pengambil?: string;
      shift?: number;
      ttd_pemohon_path?: string;
      ttd_pemohon_url?: string;
      items: Array<{
        sparepart_id?: string | null;
        nama_barang: string;
        satuan: string;
        uom_id?: string | null;
        qty: number;
        barang_baru: boolean;
        keterangan?: string;
      }>;
    }) => {
      const { data, error } = await supabase.rpc('rpc_gudang_create_material_request', {
        p_tanggal: payload.tanggal || null,
        p_area_departemen: payload.area_departemen,
        p_prioritas: payload.prioritas,
        p_technician_id: payload.technician_id || null,
        p_nama_teknisi: payload.nama_teknisi,
        p_no_wo_mesin: payload.no_wo_mesin || '',
        p_asset_id: payload.asset_id || null,
        p_keterangan_tujuan: payload.keterangan_tujuan || '',
        p_divisi_pengambil: payload.divisi_pengambil || 'Maintenance',
        p_shift: payload.shift ?? 1,
        p_ttd_pemohon_path: payload.ttd_pemohon_path || '',
        p_ttd_pemohon_url: payload.ttd_pemohon_url || '',
        p_items: payload.items,
      });
      if (error) throw error;
      return data as { id: string; req_code: string; nomor_permintaan: string };
    },
    onSuccess: () => invalidateAllGudang(qc),
  });
}

export function useApproveMaterialRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      request_id: string;
      action: 'Disetujui' | 'Ditolak' | 'Dibatalkan';
      alasan?: string;
      ttd_path?: string;
      ttd_url?: string;
    }) => {
      const { data, error } = await supabase.rpc('rpc_gudang_approve_material_request', {
        p_request_id: payload.request_id,
        p_action: payload.action,
        p_alasan: payload.alasan || '',
        p_ttd_path: payload.ttd_path || '',
        p_ttd_url: payload.ttd_url || '',
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => invalidateAllGudang(qc),
  });
}

export function useHandoverMaterialRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      request_id: string;
      ttd_penyerahan_path: string;
      ttd_penyerahan_url: string;
      catatan?: string;
    }) => {
      const { data, error } = await supabase.rpc('rpc_gudang_handover_request', {
        p_request_id: payload.request_id,
        p_ttd_penyerahan_path: payload.ttd_penyerahan_path,
        p_ttd_penyerahan_url: payload.ttd_penyerahan_url,
        p_catatan: payload.catatan || '',
      });
      if (error) throw error;
      return data as { id: string; status: string; deducted_items: number };
    },
    onSuccess: () => invalidateAllGudang(qc),
  });
}

export function useUpdateDitRit() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      req_item_id: string;
      nomor_dit: string;
      tgl_dit?: string | null;
      nomor_rit: string;
      tgl_rit?: string | null;
    }) => {
      const { data, error } = await supabase.rpc('rpc_gudang_update_dit_rit', {
        p_req_item_id: payload.req_item_id,
        p_nomor_dit: payload.nomor_dit,
        p_tgl_dit: payload.tgl_dit || null,
        p_nomor_rit: payload.nomor_rit,
        p_tgl_rit: payload.tgl_rit || null,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => invalidateAllGudang(qc),
  });
}

// ============================================================================
// 4. MUTASI STOK, RESERVASI & STOCK OPNAME
// ============================================================================
export function useSparepartTransactions(limit = 500) {
  return useQuery({
    queryKey: ['gudang_tx', limit],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('sparepart_transactions')
        .select(`
          id, id_mutasi, tanggal_transaksi, sparepart_id, work_order_id, tx_type,
          qty, masuk, keluar, uom_id, input_unit, input_qty, conversion_factor, doc_no, ref_id, area_mesin, oleh_penerima, notes,
          nomor_dit, tgl_dit, nomor_rit, tgl_rit, dit_oleh, rit_oleh, created_at,
          master_spareparts ( part_code, id_item, kode_sku_accurate, part_name, unit, category, jenis, unit_price, harga_valid )
        `)
        .order('tanggal_transaksi', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error) throw error;
      return (data || []).map((row) => ({
        ...row,
        master_spareparts: pickSingle(row.master_spareparts),
      })) as unknown as SparepartTransaction[];
    },
  });
}

export function useSparepartReservations(limit = 300) {
  return useQuery({
    queryKey: ['gudang_reservations', limit],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('sparepart_reservations')
        .select(`
          id, reservation_code, tanggal, sparepart_id, qty, untuk, oleh_nama,
          status, tgl_selesai, keterangan, created_at,
          master_spareparts ( part_code, part_name, unit, current_stock, stok_reservasi )
        `)
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error) throw error;
      return (data || []).map((row) => ({
        ...row,
        master_spareparts: pickSingle(row.master_spareparts),
      })) as unknown as SparepartReservation[];
    },
  });
}

export function useReserveStockMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      action: 'CREATE' | 'RELEASE' | 'COMPLETE';
      sparepart_id?: string | null;
      qty?: number;
      untuk?: string;
      keterangan?: string;
      reservation_id?: string | null;
    }) => {
      const { data, error } = await supabase.rpc('rpc_gudang_reserve_stock', {
        p_action: payload.action,
        p_sparepart_id: payload.sparepart_id || null,
        p_qty: payload.qty ?? 0,
        p_untuk: payload.untuk || '',
        p_keterangan: payload.keterangan || '',
        p_reservation_id: payload.reservation_id || null,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => invalidateAllGudang(qc),
  });
}

export function useStockOpnames(limit = 100) {
  return useQuery({
    queryKey: ['gudang_opnames', limit],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('stock_opnames')
        .select(`
          id, so_code, doc_no, nama_audit, tanggal_audit, auditor_name,
          total_diperiksa, jumlah_kurang, jumlah_lebih, jumlah_sesuai,
          total_nilai_selisih, keterangan, created_at,
          items:stock_opname_items (
            id, opname_id, sparepart_id, part_code, part_name, unit,
            qty_sistem, qty_fisik, selisih, status_selisih, harga_satuan, nilai_selisih, catatan
          )
        `)
        .order('tanggal_audit', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error) throw error;
      return ((data || []) as unknown as StockOpname[]).map((r) => ({
        ...r,
        items: Array.isArray(r.items) ? r.items : [],
      }));
    },
  });
}

export type StockConditionStatus = 'Aman' | 'Menipis' | 'Habis' | 'Belum dihitung';

export interface StockRekapRow {
  sparepart_id: string;
  id_item: string;
  part_code: string;
  kode_sku_accurate: string;
  part_name: string;
  category: string;
  jenis: string;
  unit: string;
  rack_location: string;
  stok_awal: number;
  stok_masuk: number;
  stok_keluar: number;
  stok_akhir: number;
  min_stock: number;
  stok_reservasi: number;
  current_stock: number;
  harga_valid: number;
  lacak_stok: boolean;
  status_stok: StockConditionStatus;
  tgl_update: string | null;
  verifikasi: string;
  tgl_verifikasi: string | null;
}

export function useStockRekap(startDate: string, endDate: string, enabled = true) {
  return useQuery({
    queryKey: ['gudang_stock_rekap', startDate, endDate],
    enabled: enabled && Boolean(startDate && endDate),
    staleTime: 1000 * 60 * 2,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('rpc_gudang_stock_rekap', {
        p_start_date: startDate,
        p_end_date: endDate,
      });
      if (error) throw error;
      return ((data || []) as Array<Record<string, unknown>>).map((row) => ({
        sparepart_id: String(row.sparepart_id || ''),
        id_item: String(row.id_item || ''),
        part_code: String(row.part_code || ''),
        kode_sku_accurate: String(row.kode_sku_accurate || ''),
        part_name: String(row.part_name || ''),
        category: String(row.category || 'Umum'),
        jenis: String(row.jenis || 'Sparepart'),
        unit: String(row.unit || 'pcs'),
        rack_location: String(row.rack_location || ''),
        stok_awal: Number(row.stok_awal || 0),
        stok_masuk: Number(row.stok_masuk || 0),
        stok_keluar: Number(row.stok_keluar || 0),
        stok_akhir: Number(row.stok_akhir || 0),
        min_stock: Number(row.min_stock || 0),
        stok_reservasi: Number(row.stok_reservasi || 0),
        current_stock: Number(row.current_stock || 0),
        harga_valid: Number(row.harga_valid || 0),
        lacak_stok: row.lacak_stok !== false,
        status_stok: (row.status_stok as StockConditionStatus) || 'Belum dihitung',
        tgl_update: row.tgl_update ? String(row.tgl_update) : null,
        verifikasi: String(row.verifikasi || 'Belum'),
        tgl_verifikasi: row.tgl_verifikasi ? String(row.tgl_verifikasi) : null,
      })) as StockRekapRow[];
    },
  });
}

export function useSubmitStockOpname() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      nama_audit: string;
      tanggal_audit?: string;
      keterangan?: string;
      items: Array<{ sparepart_id: string; qty_fisik: number; catatan?: string }>;
    }) => {
      const { data, error } = await supabase.rpc('rpc_gudang_stock_opname', {
        p_nama_audit: payload.nama_audit,
        p_tanggal_audit: payload.tanggal_audit || null,
        p_keterangan: payload.keterangan || '',
        p_items: payload.items,
      });
      if (error) throw error;
      return data as {
        id: string;
        so_code: string;
        doc_no: string;
        total_diperiksa: number;
        jumlah_kurang: number;
        jumlah_lebih: number;
        jumlah_sesuai: number;
      };
    },
    onSuccess: () => invalidateAllGudang(qc),
  });
}
