import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';

export interface Sparepart {
  id: string;
  part_code: string;
  part_name: string;
  category: string;
  unit: string;
  current_stock: number;
  min_stock: number;
  rack_location: string;
  unit_price: number;
  updated_at: string;
}

export interface Asset {
  id: string;
  asset_code: string;
  asset_name: string;
  facility: 'LBI 1' | 'LBI 2';
  area_zone: string;
  category: string;
  status: string;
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

const DEFAULT_STALE_TIME = 1000 * 60 * 5;

// 1. Query Master Spareparts
export function useSpareparts() {
  return useQuery({
    queryKey: ['spareparts'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('master_spareparts')
        .select('id, part_code, part_name, category, unit, current_stock, min_stock, rack_location, unit_price, updated_at')
        .order('part_code', { ascending: true });
      if (error) throw error;
      return (data || []) as Sparepart[];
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
      queryClient.invalidateQueries({ queryKey: ['work_orders'] });
    },
  });
}

// 3. Query Master Assets (LBI 1 & LBI 2)
export function useAssets() {
  return useQuery({
    queryKey: ['assets'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('master_assets')
        .select('id, asset_code, asset_name, facility, area_zone, category, status')
        .order('asset_code', { ascending: true });
      if (error) throw error;
      return (data || []) as Asset[];
    },
  });
}

// 4. Query Daftar Teknisi Pelaksana (STRICT: super_admin dikecualikan!)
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
        .order('full_name', { ascending: true });
      if (error) throw error;
      return (data || []) as TechnicianUser[];
    },
  });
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
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) throw error;
      return (data || []) as WorkOrder[];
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
          if (txErr) throw txErr;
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