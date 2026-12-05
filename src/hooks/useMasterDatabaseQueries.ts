import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';

const DEFAULT_STALE_TIME = 1000 * 60 * 5;

export type AssetDivisi = 'Mesin Produksi' | 'Facility' | 'Utility';
export type AssetGedungArea = 'LBI 1' | 'LBI 2 - Mandu' | 'LBI 2 - Seaweed';
export type AssetLokasi = 'Mesin LBI 1' | 'Mesin LBI 2' | 'Fac & Utl LBI 1' | 'Fac & Utl LBI 2';
export type AssetKritikalitas = 'Low' | 'Medium' | 'High' | 'Critical';

export interface AssetSpecRecord {
  id: string;
  asset_id: string;
  id_mesin: string;
  kritikalitas: AssetKritikalitas;
  merk: string;
  model: string;
  no_seri: string;
  tahun: string;
  kapasitas: string;
  daya: string;
  tegangan: string;
  vendor: string;
  tgl_instalasi: string | null;
  manual_url: string;
  spek_lain: string;
  catatan: string;
  komponen_utama: string;
  foto_path: string;
  foto_url: string;
  updated_at: string;
}

export interface MasterAssetFull {
  id: string;
  asset_code: string;
  asset_name: string;
  facility: 'LBI 1' | 'LBI 2';
  area_zone: string;
  category: string;
  status: string;
  legacy_machine_id: string | null;
  divisi: AssetDivisi;
  gedung_area: AssetGedungArea;
  lokasi: AssetLokasi;
  area_proses: string;
  no_urut_pm: number | null;
  id_equipment: string;
  tgl_nonaktif_pm: string | null;
  catatan_pm: string;
  ikut_pm: boolean;
  tgl_disposan: string | null;
  ket_disposan: string;
  updated_at: string;
  asset_specs?: AssetSpecRecord | null;
}

export interface AssetCategory {
  id: string;
  legacy_id: string | null;
  pekerjaan: string;
  area: string;
  divisi: AssetDivisi;
  daftar_mesin: string[];
  is_active: boolean;
  updated_at: string;
}

export interface MasterTechnician {
  id: string;
  legacy_tek_id: string | null;
  user_id: string | null;
  nama: string;
  inisial: string;
  jabatan: string;
  nik: string;
  no_hp: string;
  divisi: string;
  shift_default: number | null;
  status_kepegawaian: string;
  tgl_awal: string | null;
  tgl_akhir: string | null;
  catatan: string;
  foto_path: string;
  is_active: boolean;
  updated_at: string;
  linked_user?: {
    id: string;
    username: string;
    full_name: string;
    role: string;
    is_active: boolean;
  } | null;
}

export interface EligibleTechnicianUser {
  id: string;
  username: string;
  full_name: string;
  role: string;
  department: string;
  is_active: boolean;
}

export interface SparepartCategory {
  id: string;
  kategori: string;
  kode_prefix: string;
  lacak_stok: boolean;
  urut: number;
  is_active: boolean;
}

export interface UomUnit {
  id: string;
  kode_satuan: string;
  nama_satuan: string;
  deskripsi: string;
  is_active: boolean;
}

export interface VendorRecord {
  id: string;
  vendor_code: string;
  nama_vendor: string;
  kontak: string;
  telepon: string;
  email: string;
  alamat: string;
  catatan: string;
  status: 'Aktif' | 'Nonaktif';
  updated_at: string;
}

export interface ToolMasterRecord {
  id: string;
  kode_alat: string;
  nama_alat: string;
  kategori: string;
  lokasi_simpan: string;
  jumlah_total: number;
  jumlah_tersedia: number;
  kondisi: 'Baik' | 'Perlu Perbaikan' | 'Rusak';
  catatan: string;
  is_active: boolean;
  created_by?: string | null;
  updated_at: string;
}

export interface GudangkuSettingRow {
  key: string;
  namespace: string;
  value: unknown;
  keterangan: string;
  updated_at: string;
}

export interface MachineIssueReport {
  id: string;
  report_code: string;
  reported_at: string;
  asset_id: string | null;
  id_mesin: string;
  nama_mesin: string;
  lokasi: string;
  nama_pelapor: string;
  departemen: 'Produksi' | 'Warehouse' | 'QC' | 'Maintenance' | 'Lainnya';
  deskripsi: string;
  is_machine_stopped: boolean;
  status_mesin: 'Berhenti' | 'Beroperasi dengan Kendala' | 'Rusak';
  status: 'Baru' | 'Tim dikerahkan & Jadi WO' | 'Ditutup';
  work_order_id: string | null;
  no_wo: string;
  ttd_pelapor_path: string;
  ttd_pelapor_data: string;
  ditindak_oleh: string;
  ditindak_pada: string | null;
  catatan: string;
  source_channel: string;
}

export interface QrPrintLogRow {
  id: string;
  printed_at: string;
  label_type: 'MESIN_50MM' | 'SPAREPART_35MM' | 'PM_A4';
  item_code: string;
  item_name: string;
  lokasi: string;
  printed_by_name: string;
  batch_code: string;
  jumlah_label: number;
}

function pickSingle<T>(val: T | T[] | null | undefined): T | null {
  if (!val) return null;
  return Array.isArray(val) ? val[0] ?? null : val;
}

// ============================================================================
// 1. MASTER ASET MESIN + SPEK MESIN + LOG CETAK QR
// ============================================================================
export function useMasterAssetsWithSpecs() {
  return useQuery({
    queryKey: ['master_assets_full'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('master_assets')
        .select(
          `
          id, asset_code, asset_name, facility, area_zone, category, status,
          legacy_machine_id, divisi, gedung_area, lokasi, area_proses,
          no_urut_pm, id_equipment, tgl_nonaktif_pm, catatan_pm, ikut_pm,
          tgl_disposan, ket_disposan, updated_at,
          asset_specs (
            id, asset_id, id_mesin, kritikalitas, merk, model, no_seri, tahun,
            kapasitas, daya, tegangan, vendor, tgl_instalasi, manual_url,
            spek_lain, catatan, komponen_utama, foto_path, foto_url, updated_at
          )
        `
        )
        .order('lokasi', { ascending: true })
        .order('asset_code', { ascending: true });

      if (error) throw error;
      return (data || []).map((row) => ({
        ...row,
        asset_specs: pickSingle(row.asset_specs as AssetSpecRecord | AssetSpecRecord[] | null),
      })) as MasterAssetFull[];
    },
  });
}

export function useSaveAssetWithSpec() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      asset: Partial<MasterAssetFull>;
      spec: Partial<AssetSpecRecord>;
    }) => {
      const { data, error } = await supabase.rpc('rpc_save_asset_with_spec', {
        p_asset: params.asset,
        p_spec: params.spec,
      });
      if (error) throw error;
      return data as string;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['master_assets_full'] });
      qc.invalidateQueries({ queryKey: ['assets'] });
      qc.invalidateQueries({ queryKey: ['work_orders'] });
    },
  });
}

export function useDeleteAsset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (assetId: string) => {
      const { error } = await supabase.from('master_assets').delete().eq('id', assetId);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['master_assets_full'] });
      qc.invalidateQueries({ queryKey: ['assets'] });
    },
  });
}

export function useQrPrintLogs() {
  return useQuery({
    queryKey: ['qr_print_logs'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('asset_qr_print_logs')
        .select('id, printed_at, label_type, item_code, item_name, lokasi, printed_by_name, batch_code, jumlah_label')
        .order('printed_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      return (data || []) as QrPrintLogRow[];
    },
  });
}

export function useLogQrPrint() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      labelType: 'MESIN_50MM' | 'SPAREPART_35MM' | 'PM_A4';
      items: Array<{
        asset_id?: string | null;
        sparepart_id?: string | null;
        item_code: string;
        item_name: string;
        lokasi?: string;
        jumlah_label?: number;
      }>;
    }) => {
      const { data, error } = await supabase.rpc('rpc_log_qr_print', {
        p_label_type: params.labelType,
        p_items: params.items,
      });
      if (error) throw error;
      return data as string;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['qr_print_logs'] });
    },
  });
}

// ============================================================================
// 2. LAPORAN MASALAH QR (`machine_issue_reports`)
// ============================================================================
export function useMachineIssueReports() {
  return useQuery({
    queryKey: ['machine_issue_reports'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('machine_issue_reports')
        .select(
          'id, report_code, reported_at, asset_id, id_mesin, nama_mesin, lokasi, nama_pelapor, departemen, deskripsi, is_machine_stopped, status_mesin, status, work_order_id, no_wo, ttd_pelapor_path, ttd_pelapor_data, ditindak_oleh, ditindak_pada, catatan, source_channel'
        )
        .order('reported_at', { ascending: false })
        .limit(200);
      if (error) throw error;
      return (data || []) as MachineIssueReport[];
    },
  });
}

// ============================================================================
// 3. MASTER TEKNISI (STRICTLY EXCLUDING super_admin & viewer)
// ============================================================================
export function useMasterTechnicians() {
  return useQuery({
    queryKey: ['master_technicians'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('technicians')
        .select(
          `
          id, legacy_tek_id, user_id, nama, inisial, jabatan, nik, no_hp,
          divisi, shift_default, status_kepegawaian, tgl_awal, tgl_akhir,
          catatan, foto_path, is_active, updated_at,
          linked_user:users!technicians_user_id_fkey (
            id, username, full_name, role, is_active
          )
        `
        )
        .order('nama', { ascending: true });

      if (error) throw error;
      return (data || [])
        .map((row) => ({
          ...row,
          linked_user: pickSingle(
            row.linked_user as MasterTechnician['linked_user'] | MasterTechnician['linked_user'][]
          ),
        }))
        .filter(
          (row) =>
            row.linked_user?.role !== 'super_admin' && row.linked_user?.role !== 'viewer'
        ) as MasterTechnician[];
    },
  });
}

export function useEligibleTechnicianUsers() {
  return useQuery({
    queryKey: ['eligible_technician_users'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('users')
        .select('id, username, full_name, role, department, is_active')
        .eq('is_active', true)
        .neq('role', 'super_admin')
        .neq('role', 'viewer')
        .order('full_name', { ascending: true });
      if (error) throw error;
      return (data || []) as EligibleTechnicianUser[];
    },
  });
}

export function useSaveTechnician() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: Partial<MasterTechnician> & { id?: string }) => {
      const { id, linked_user: _ignored, ...clean } = payload;
      if (id) {
        const { data, error } = await supabase
          .from('technicians')
          .update({ ...clean, updated_at: new Date().toISOString() })
          .eq('id', id)
          .select()
          .single();
        if (error) throw error;
        return data;
      }
      const { data, error } = await supabase.from('technicians').insert([clean]).select().single();
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['master_technicians'] });
      qc.invalidateQueries({ queryKey: ['technicians'] });
    },
  });
}

export function useDeleteTechnician() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('technicians').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['master_technicians'] });
      qc.invalidateQueries({ queryKey: ['technicians'] });
    },
  });
}

// ============================================================================
// 4. KATEGORI SPAREPART, UOM & KATEGORI MESIN
// ============================================================================
export function useSparepartCategories() {
  return useQuery({
    queryKey: ['sparepart_categories'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('sparepart_categories')
        .select('id, kategori, kode_prefix, lacak_stok, urut, is_active')
        .order('urut', { ascending: true })
        .order('kategori', { ascending: true });
      if (error) throw error;
      return (data || []) as SparepartCategory[];
    },
  });
}

export function useSaveSparepartCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: Partial<SparepartCategory> & { id?: string }) => {
      const { id, ...rest } = payload;
      if (id) {
        const { data, error } = await supabase
          .from('sparepart_categories')
          .update({ ...rest, updated_at: new Date().toISOString() })
          .eq('id', id)
          .select()
          .single();
        if (error) throw error;
        return data;
      }
      const { data, error } = await supabase
        .from('sparepart_categories')
        .insert([rest])
        .select()
        .single();
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sparepart_categories'] });
    },
  });
}

export function useDeleteSparepartCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('sparepart_categories').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sparepart_categories'] });
    },
  });
}

export function useUomUnits() {
  return useQuery({
    queryKey: ['uom_units'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('uom_units')
        .select('id, kode_satuan, nama_satuan, deskripsi, is_active')
        .order('kode_satuan', { ascending: true });
      if (error) throw error;
      return (data || []) as UomUnit[];
    },
  });
}

export function useSaveUomUnit() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: Partial<UomUnit> & { id?: string }) => {
      const { id, ...rest } = payload;
      if (id) {
        const { data, error } = await supabase
          .from('uom_units')
          .update({ ...rest, updated_at: new Date().toISOString() })
          .eq('id', id)
          .select()
          .single();
        if (error) throw error;
        return data;
      }
      const { data, error } = await supabase.from('uom_units').insert([rest]).select().single();
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['uom_units'] });
    },
  });
}

export function useDeleteUomUnit() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('uom_units').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['uom_units'] });
    },
  });
}

export function useAssetCategories() {
  return useQuery({
    queryKey: ['asset_categories'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('asset_categories')
        .select('id, legacy_id, pekerjaan, area, divisi, daftar_mesin, is_active, updated_at')
        .order('pekerjaan', { ascending: true });
      if (error) throw error;
      return (data || []) as AssetCategory[];
    },
  });
}

export function useSaveAssetCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: Partial<AssetCategory> & { id?: string }) => {
      const { id, ...rest } = payload;
      if (id) {
        const { data, error } = await supabase
          .from('asset_categories')
          .update({ ...rest, updated_at: new Date().toISOString() })
          .eq('id', id)
          .select()
          .single();
        if (error) throw error;
        return data;
      }
      const { data, error } = await supabase
        .from('asset_categories')
        .insert([rest])
        .select()
        .single();
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['asset_categories'] });
    },
  });
}

export function useDeleteAssetCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('asset_categories').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['asset_categories'] });
    },
  });
}

// ============================================================================
// 5. MASTER VENDOR (`vendors`)
// ============================================================================
export function useVendors() {
  return useQuery({
    queryKey: ['vendors'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('vendors')
        .select('id, vendor_code, nama_vendor, kontak, telepon, email, alamat, catatan, status, updated_at')
        .order('vendor_code', { ascending: true });
      if (error) throw error;
      return (data || []) as VendorRecord[];
    },
  });
}

export function useSaveVendor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: Partial<VendorRecord> & { id?: string }) => {
      const { id, ...rest } = payload;
      if (id) {
        const { data, error } = await supabase
          .from('vendors')
          .update({ ...rest, updated_at: new Date().toISOString() })
          .eq('id', id)
          .select()
          .single();
        if (error) throw error;
        return data;
      }
      const { data, error } = await supabase.from('vendors').insert([rest]).select().single();
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['vendors'] });
    },
  });
}

export function useDeleteVendor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('vendors').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['vendors'] });
    },
  });
}

// ============================================================================
// 6. MASTER ALAT (`tools_master`)
// ============================================================================
export function useToolsMaster() {
  return useQuery({
    queryKey: ['tools_master'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('tools_master')
        .select('id, kode_alat, nama_alat, kategori, lokasi_simpan, jumlah_total, jumlah_tersedia, kondisi, catatan, is_active, updated_at')
        .order('kode_alat', { ascending: true });
      if (error) throw error;
      return (data || []) as ToolMasterRecord[];
    },
  });
}

export function useSaveToolMaster() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: Partial<ToolMasterRecord> & { id?: string }) => {
      const { id, ...rest } = payload;
      if (id) {
        const { data, error } = await supabase
          .from('tools_master')
          .update({ ...rest, updated_at: new Date().toISOString() })
          .eq('id', id)
          .select()
          .single();
        if (error) throw error;
        return data;
      }
      const { data, error } = await supabase.from('tools_master').insert([rest]).select().single();
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tools_master'] });
    },
  });
}

export function useDeleteToolMaster() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('tools_master').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tools_master'] });
    },
  });
}

// ============================================================================
// 7. SETTING GUDANGKU (`app_settings` namespace 'gudangku')
// ============================================================================
export function useGudangkuSettings() {
  return useQuery({
    queryKey: ['gudangku_settings'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('app_settings')
        .select('key, namespace, value, keterangan, updated_at')
        .eq('namespace', 'gudangku')
        .order('key', { ascending: true });
      if (error) throw error;
      return (data || []) as GudangkuSettingRow[];
    },
  });
}

export function useSaveGudangkuSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (
      entries: Array<{ key: string; value: unknown; keterangan?: string }>
    ) => {
      const { data, error } = await supabase.rpc('rpc_save_gudangku_settings', {
        p_entries: entries,
      });
      if (error) throw error;
      return data as number;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['gudangku_settings'] });
    },
  });
}
