import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import type { SparepartUomConversion } from '../lib/uomUtils';

export interface Sparepart {
  id: string;
  id_item?: string | null;
  part_code: string;
  kode_sku_accurate?: string;
  part_name: string;
  category: string;
  jenis?: 'Sparepart' | 'Consumable' | 'Tool' | 'Jasa' | 'Project';
  base_uom_id?: string | null;
  unit: string;
  uom_conversions?: SparepartUomConversion[];
  merk_spek?: string;
  current_stock: number;
  min_stock: number;
  stok_maksimal?: number;
  rack_location: string;
  area_mesin?: string;
  compatible_asset_ids?: string[];
  compatible_building_ids?: string[];
  compatible_room_ids?: string[];
  unit_price: number;
  harga_po_terakhir?: number;
  harga_valid?: number;
  stok_reservasi?: number;
  lacak_stok?: boolean;
  status?: 'Aktif' | 'Nonaktif';
  verifikasi?: 'Belum' | 'Terverifikasi';
  tgl_verifikasi?: string | null;
  tgl_update_stok?: string | null;
  sumber?: string;
  catatan?: string;
  foto_path?: string;
  updated_at: string;
}

export interface Asset {
  id: string;
  asset_code: string;
  asset_name: string;
  building_id?: string | null;
  building_code?: string;
  room_id?: string | null;
  room_code?: string;
  area_id?: string | null;
  area_proses?: string;
  facility: 'LBI 1' | 'LBI 2';
  area_zone: string;
  category: string;
  status: string;
  divisi?: 'Mesin Produksi' | 'Facility' | 'Utility';
  gedung_area?: 'LBI 1' | 'LBI 2 - Mandu' | 'LBI 2 - Seaweed';
  lokasi?: 'Mesin LBI 1' | 'Mesin LBI 2' | 'Fac & Utl LBI 1' | 'Fac & Utl LBI 2';
  ikut_pm?: boolean;
}

export interface TechnicianUser {
  id: string;
  username: string;
  full_name: string;
  role: 'admin' | 'teknisi';
  department: string;
}

export interface WorkOrder {
  id: string;
  wo_number: string;
  asset_id: string;
  sparepart_id: string | null;
  sparepart_qty: number;
  problem_description: string;
  action_taken: string;
  priority: 'Low' | 'Medium' | 'High' | 'Critical';
  status: 'Approval' | 'Open' | 'In Progress' | 'Waiting Part' | 'Done' | 'Verified';
  assigned_technician_id: string | null;
  downtime_minutes: number;
  created_at: string;
  master_assets?: { asset_code: string; asset_name: string; facility: string };
  master_spareparts?: { part_code: string; part_name: string; unit: string; current_stock: number };
  technician?: { full_name: string };
}

const DEFAULT_STALE_TIME = 1000 * 60;

interface RawSparepartConversionRow {
  id: string;
  sparepart_id: string;
  uom_id: string;
  conversion_factor: number | string;
  level: number;
  uom_units?: { kode_satuan: string; nama_satuan: string } | { kode_satuan: string; nama_satuan: string }[] | null;
}

// 1. Query Master Spareparts (termasuk Multi-Satuan / konversi maks. 3 satuan per SKU)
export function useSpareparts() {
  return useQuery({
    queryKey: ['spareparts'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      let { data, error } = await supabase
        .from('master_spareparts')
        .select(
          `id, id_item, part_code, kode_sku_accurate, part_name, category, jenis, base_uom_id, unit, merk_spek, current_stock, min_stock, stok_maksimal, rack_location, area_mesin, compatible_asset_ids, compatible_building_ids, compatible_room_ids, unit_price, harga_po_terakhir, harga_valid, stok_reservasi, lacak_stok, status, verifikasi, tgl_verifikasi, tgl_update_stok, sumber, catatan, foto_path, updated_at,
          sparepart_uom_conversions ( id, sparepart_id, uom_id, conversion_factor, level, uom_units ( kode_satuan, nama_satuan ) )`
        )
        .order('part_code', { ascending: true });

      if (error && error.code === '42703') {
        const fallback = await supabase
          .from('master_spareparts')
          .select(
            `id, id_item, part_code, kode_sku_accurate, part_name, category, jenis, base_uom_id, unit, merk_spek, current_stock, min_stock, stok_maksimal, rack_location, area_mesin, unit_price, harga_po_terakhir, harga_valid, stok_reservasi, lacak_stok, status, verifikasi, tgl_verifikasi, tgl_update_stok, sumber, catatan, foto_path, updated_at,
            sparepart_uom_conversions ( id, sparepart_id, uom_id, conversion_factor, level, uom_units ( kode_satuan, nama_satuan ) )`
          )
          .order('part_code', { ascending: true });
        data = fallback.data as typeof data;
        error = fallback.error;
      }

      if (error) throw error;

      return ((data || []) as Array<Record<string, unknown>>).map((row) => {
        const rawConvs = (row.sparepart_uom_conversions as RawSparepartConversionRow[] | null) || [];
        const conversions: SparepartUomConversion[] = rawConvs
          .map((c): SparepartUomConversion => {
            const rel = Array.isArray(c.uom_units) ? c.uom_units[0] : c.uom_units;
            return {
              id: c.id,
              sparepart_id: c.sparepart_id,
              uom_id: c.uom_id,
              conversion_factor: Number(c.conversion_factor),
              level: (c.level === 3 ? 3 : 2) as 2 | 3,
              kode_satuan: rel?.kode_satuan || '',
              nama_satuan: rel?.nama_satuan || rel?.kode_satuan || '',
            };
          })
          .filter((c) => Boolean(c.uom_id && c.kode_satuan && c.conversion_factor > 0))
          .sort((a, b) => a.level - b.level);

        const cleanRow = { ...row } as Record<string, unknown>;
        delete cleanRow.sparepart_uom_conversions;
        return {
          ...(cleanRow as unknown as Sparepart),
          uom_conversions: conversions,
        };
      });
    },
  });
}

export interface SaveSparepartWithUomsPayload {
  sparepart: Partial<Sparepart> & { id?: string };
  base_uom_id: string;
  conversions: { uom_id: string; conversion_factor: number }[];
}

// 2A. Mutation Atomik Simpan Master Sparepart + Multi-Satuan via RPC
export function useSaveSparepartWithUoms() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ sparepart, base_uom_id, conversions }: SaveSparepartWithUomsPayload) => {
      const { data, error } = await supabase.rpc('rpc_save_sparepart_with_uoms', {
        p_sparepart: sparepart,
        p_base_uom_id: base_uom_id,
        p_conversions: conversions,
      });
      if (error) throw error;
      return data as string;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['spareparts'] });
      queryClient.invalidateQueries({ queryKey: ['gudang_stock_rekap'] });
      queryClient.invalidateQueries({ queryKey: ['work_orders'] });
      queryClient.invalidateQueries({ queryKey: ['gudang_pr'] });
      queryClient.invalidateQueries({ queryKey: ['gudang_po'] });
      queryClient.invalidateQueries({ queryKey: ['gudang_ro'] });
      queryClient.invalidateQueries({ queryKey: ['gudang_requests'] });
    },
  });
}

export function useDeleteSparepart() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('master_spareparts').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['spareparts'] });
      queryClient.invalidateQueries({ queryKey: ['gudang_stock_rekap'] });
      queryClient.invalidateQueries({ queryKey: ['work_orders'] });
    },
  });
}

export interface RebaseSparepartUomPayload {
  sparepart_id: string;
  new_base_uom_id: string;
  multiplier: number;
}

export interface RebaseSparepartUomResult {
  sparepart_id: string;
  old_base_unit: string;
  new_base_unit: string;
  multiplier: number;
  new_stock: number;
}

// 2B. Mutation Atomik Re-Basing Satuan Dasar ke Satuan Lebih Kecil
export function useRebaseSparepartUom() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: RebaseSparepartUomPayload) => {
      const { data, error } = await supabase.rpc('rpc_rebase_sparepart_base_uom', {
        p_sparepart_id: payload.sparepart_id,
        p_new_base_uom_id: payload.new_base_uom_id,
        p_multiplier: payload.multiplier,
      });
      if (error) throw error;
      return data as RebaseSparepartUomResult;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['spareparts'] });
      queryClient.invalidateQueries({ queryKey: ['work_orders'] });
      queryClient.invalidateQueries({ queryKey: ['gudang_tx'] });
      queryClient.invalidateQueries({ queryKey: ['gudang_pr'] });
      queryClient.invalidateQueries({ queryKey: ['gudang_po'] });
      queryClient.invalidateQueries({ queryKey: ['gudang_ro'] });
      queryClient.invalidateQueries({ queryKey: ['gudang_requests'] });
      queryClient.invalidateQueries({ queryKey: ['gudang_reservations'] });
      queryClient.invalidateQueries({ queryKey: ['gudang_vendor_matrix'] });
    },
  });
}

// 2. Mutation Simpan / Edit Sparepart -> Otomatis Invalidasi Cache Lintas Tab
export function useSaveSparepart() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: Partial<Sparepart> & { id?: string }) => {
      if (payload.id) {
        const { id, ...rest } = payload;
        const { data, error } = await supabase
          .from('master_spareparts')
          .update({ ...rest, updated_at: new Date().toISOString() })
          .eq('id', id)
          .select()
          .single();
        if (error) throw error;
        return data;
      } else {
        const { data, error } = await supabase
          .from('master_spareparts')
          .insert([payload])
          .select()
          .single();
        if (error) throw error;
        return data;
      }
    },
    onSuccess: () => {
      // Memicu sinkronisasi instan ke Tab Work Order, Rekap Stok, dan seluruh tab lain
      queryClient.invalidateQueries({ queryKey: ['spareparts'] });
      queryClient.invalidateQueries({ queryKey: ['gudang_stock_rekap'] });
      queryClient.invalidateQueries({ queryKey: ['work_orders'] });
    },
  });
}

// 3. Query Master Assets (LBI 1 & LBI 2 + Relasi UUID building_id & room_id)
export function useAssets() {
  return useQuery({
    queryKey: ['assets'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      let { data, error } = await supabase
        .from('master_assets')
        .select(
          'id, asset_code, asset_name, building_id, building_code, room_id, room_code, area_id, area_proses, facility, area_zone, category, status, divisi, gedung_area, lokasi, ikut_pm'
        )
        .order('asset_code', { ascending: true });
      if (error && error.code === '42703') {
        const fb = await supabase
          .from('master_assets')
          .select(
            'id, asset_code, asset_name, facility, area_zone, category, status, divisi, gedung_area, lokasi, ikut_pm'
          )
          .order('asset_code', { ascending: true });
        data = fb.data as typeof data;
        error = fb.error;
      }
      if (error) throw error;
      return (data || []) as Asset[];
    },
  });
}

// 4. Query Daftar Teknisi Pelaksana (STRICT: super_admin & viewer dikecualikan!)
export function useTechnicians() {
  return useQuery({
    queryKey: ['technicians'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('users')
        .select('id, username, full_name, role, department')
        .eq('is_active', true)
        .neq('role', 'super_admin')
        .neq('role', 'viewer')
        .order('full_name', { ascending: true });
      if (error) throw error;
      return (data || []) as TechnicianUser[];
    },
  });
}

function pickSingleRelation<T>(value: T | T[] | null | undefined): T | undefined {
  if (!value) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

// 5. Query Work Orders (Join Aset, Sparepart, dan Teknisi)
export function useWorkOrders() {
  return useQuery({
    queryKey: ['work_orders'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('work_orders')
        .select(`
          id,
          wo_number,
          asset_id,
          sparepart_id,
          sparepart_qty,
          problem_description,
          action_taken,
          priority,
          status,
          assigned_technician_id,
          downtime_minutes,
          created_at,
          master_assets ( asset_code, asset_name, facility ),
          master_spareparts ( part_code, part_name, unit, current_stock ),
          technician:users!work_orders_assigned_technician_id_fkey ( full_name )
        `)
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) throw error;
      return (data || []).map((row) => ({
        ...row,
        master_assets: pickSingleRelation(row.master_assets),
        master_spareparts: pickSingleRelation(row.master_spareparts),
        technician: pickSingleRelation(row.technician),
      })) as WorkOrder[];
    },
  });
}

// 6. Mutation Simpan Work Order (+ Catat Pemakaian Sparepart jika ada)
export function useSaveWorkOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      id?: string;
      wo_number: string;
      asset_id: string;
      sparepart_id: string | null;
      sparepart_qty: number;
      problem_description: string;
      action_taken: string;
      priority: WorkOrder['priority'];
      status: WorkOrder['status'];
      assigned_technician_id: string | null;
      downtime_minutes: number;
      user_id?: string;
    }) => {
      const { user_id, id, ...woData } = payload;

      if (id) {
        const { data, error } = await supabase
          .from('work_orders')
          .update({ ...woData, updated_at: new Date().toISOString() })
          .eq('id', id)
          .select()
          .single();
        if (error) throw error;
        return data;
      } else {
        const { data: createdWo, error } = await supabase
          .from('work_orders')
          .insert([{ ...woData, requested_by: user_id || null }])
          .select()
          .single();
        if (error) throw error;

        // Jika WO baru langsung memakai sparepart, potong stok lewat sparepart_transactions
        if (woData.sparepart_id && woData.sparepart_qty > 0) {
          const { error: txErr } = await supabase.from('sparepart_transactions').insert([
            {
              sparepart_id: woData.sparepart_id,
              work_order_id: createdWo.id,
              tx_type: 'OUT',
              qty: woData.sparepart_qty,
              notes: `Pemakaian otomatis dari ${woData.wo_number}`,
              created_by: user_id || null,
            },
          ]);
          if (txErr) {
            // Rollback best-effort agar tidak menyisakan WO tanpa catatan potong stok
            await supabase.from('work_orders').delete().eq('id', createdWo.id);
            throw txErr;
          }
        }
        return createdWo;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['work_orders'] });
      queryClient.invalidateQueries({ queryKey: ['spareparts'] });
    },
  });
}

export interface MonitoringLogRow {
  id: string;
  log_date: string;
  shift: number;
  submitted_by: string;
  submitted_at: string;
}

// 7. Query Riwayat Monitoring Logs (dengan caching + limit agar hemat bandwidth)
export function useMonitoringLogs(filterDate?: string) {
  return useQuery({
    queryKey: ['monitoring_logs', filterDate || 'all'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      let query = supabase
        .from('monitoring_logs')
        .select('id, log_date, shift, submitted_by, submitted_at')
        .order('log_date', { ascending: false })
        .order('shift', { ascending: true })
        .limit(100);

      if (filterDate) query = query.eq('log_date', filterDate);

      const { data, error } = await query;
      if (error) throw error;
      return (data || []) as MonitoringLogRow[];
    },
  });
}