import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useTabStore } from '../stores/useTabStore';
import { useMasterLocationStore } from '../stores/useMasterLocationStore';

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

export type EquipmentNumberingMode = 'manual' | 'auto';

export interface MachineInitialRecord {
  id: string;
  keyword_nama_mesin: string;
  inisial: string;
  keterangan: string;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface MasterAssetFull {
  id: string;
  system_code?: string | null;
  equipment_prefix?: string | null;
  asset_code: string;
  asset_name: string;
  numbering_mode?: EquipmentNumberingMode;
  procurement_period?: string;
  machine_abbr?: string;
  building_id?: string | null;
  building_code?: string;
  room_code?: string;
  physical_position?: string;
  facility: 'LBI 1' | 'LBI 2';
  area_zone: string;
  category: string;
  status: string;
  legacy_machine_id: string | null;
  divisi: AssetDivisi;
  gedung_area: AssetGedungArea;
  lokasi: AssetLokasi;
  area_id?: string | null;
  room_id?: string | null;
  area_proses: string;
  no_urut_pm: number | null;
  sort_order?: number | null;
  id_equipment: string;
  tgl_nonaktif_pm: string | null;
  catatan_pm: string;
  ikut_pm: boolean;
  pm_wajib_foto?: boolean;
  pm_items_enabled?: boolean;
  tgl_disposan: string | null;
  ket_disposan: string;
  regenerate_code?: boolean;
  updated_at: string;
  master_rooms?: {
    id: string;
    room_code: string;
    room_name: string;
    parent_building_id?: string | null;
    building_code?: string;
  } | null;
  asset_specs?: AssetSpecRecord | null;
}

export interface AssetCategory {
  id: string;
  category_code?: string | null;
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
  tech_code?: string | null;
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
  category_code?: string | null;
  kategori: string;
  kode_prefix: string;
  lacak_stok: boolean;
  urut: number;
  is_active: boolean;
}

export interface UomUnit {
  id: string;
  uom_code?: string | null;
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
  id_item?: string | null;
  kode_alat: string;
  kode_prefix?: string | null;
  kode_sku_accurate?: string | null;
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
  const storeAssets = useMasterLocationStore((s) => s.assets);
  const storeLoaded = useMasterLocationStore((s) => s.assetsLoaded);

  const query = useQuery({
    queryKey: ['master_assets_full'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      let { data, error } = await supabase
        .from('master_assets')
        .select(
          `
          id, system_code, equipment_prefix, asset_code, asset_name,
          numbering_mode, procurement_period, machine_abbr, building_id, building_code,
          room_code, physical_position,
          facility, area_zone, category, status,
          legacy_machine_id, divisi, gedung_area, lokasi, area_id, room_id, area_proses,
          no_urut_pm, sort_order, id_equipment, tgl_nonaktif_pm, catatan_pm, ikut_pm, pm_wajib_foto, pm_items_enabled,
          tgl_disposan, ket_disposan, updated_at,
          master_rooms ( id, room_code, room_name, parent_building_id, building_code ),
          asset_specs (
            id, asset_id, id_mesin, kritikalitas, merk, model, no_seri, tahun,
            kapasitas, daya, tegangan, vendor, tgl_instalasi, manual_url,
            spek_lain, catatan, komponen_utama, foto_path, foto_url, updated_at
          )
        `
        )
        .order('lokasi', { ascending: true })
        .order('asset_code', { ascending: true });

      if (error && (error.code === '42703' || error.code === 'PGRST200')) {
        const fallback = await supabase
          .from('master_assets')
          .select(
            `
            id, system_code, equipment_prefix, asset_code, asset_name,
            numbering_mode, procurement_period, machine_abbr, building_code,
            room_code, physical_position,
            facility, area_zone, category, status,
            legacy_machine_id, divisi, gedung_area, lokasi, area_id, room_id, area_proses,
            no_urut_pm, id_equipment, tgl_nonaktif_pm, catatan_pm, ikut_pm,
            tgl_disposan, ket_disposan, updated_at,
            master_rooms ( id, room_code, room_name, parent_building_id, building_code ),
            asset_specs (
              id, asset_id, id_mesin, kritikalitas, merk, model, no_seri, tahun,
              kapasitas, daya, tegangan, vendor, tgl_instalasi, manual_url,
              spek_lain, catatan, komponen_utama, foto_path, foto_url, updated_at
            )
          `
          )
          .order('lokasi', { ascending: true })
          .order('asset_code', { ascending: true });
        data = fallback.data as typeof data;
        error = fallback.error;
      }

      if (error) throw error;
      const mapped = (data || []).map((row, idx) => {
        const linkedRoom = pickSingle(
          (row as { master_rooms?: MasterAssetFull['master_rooms'] | MasterAssetFull['master_rooms'][] })
            .master_rooms
        );
        return {
          ...row,
          system_code:
            (row as { system_code?: string | null }).system_code ||
            `AST-${String(idx + 1).padStart(4, '0')}`,
          numbering_mode:
            ((row as { numbering_mode?: EquipmentNumberingMode | null }).numbering_mode === 'auto'
              ? 'auto'
              : 'manual') as EquipmentNumberingMode,
          procurement_period:
            (row as { procurement_period?: string | null }).procurement_period || '000000',
          machine_abbr: (row as { machine_abbr?: string | null }).machine_abbr || '',
          building_id:
            (row as { building_id?: string | null }).building_id ||
            linkedRoom?.parent_building_id ||
            null,
          building_code: (row as { building_code?: string | null }).building_code || '',
          room_code:
            linkedRoom?.room_code ||
            (row as { room_code?: string | null }).room_code ||
            'RM00',
          sort_order:
            (row as { sort_order?: number | null }).sort_order ??
            (row as { no_urut_pm?: number | null }).no_urut_pm ??
            null,
          physical_position:
            (row as { physical_position?: string | null }).physical_position || '',
          pm_items_enabled: Boolean(
            (row as { pm_items_enabled?: boolean | null }).pm_items_enabled
          ),
          master_rooms: linkedRoom,
          asset_specs: pickSingle(row.asset_specs as AssetSpecRecord | AssetSpecRecord[] | null),
        };
      }) as MasterAssetFull[];

      useMasterLocationStore.getState().setAssets(mapped);
      return mapped;
    },
  });

  const data = query.data ?? (storeLoaded ? storeAssets : []);
  return {
    ...query,
    data,
  };
}

function invalidateAllMachineRelatedQueries(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: ['master_assets_full'] });
  qc.invalidateQueries({ queryKey: ['assets'] });
  qc.invalidateQueries({ queryKey: ['work_orders'] });
  qc.invalidateQueries({ queryKey: ['pm_plans'] });
  qc.invalidateQueries({ queryKey: ['pm_histories'] });
  qc.invalidateQueries({ queryKey: ['pm_checklist_templates'] });
  qc.invalidateQueries({ queryKey: ['pm_schedule_revisions'] });
  qc.invalidateQueries({ queryKey: ['activity_logs'] });
  qc.invalidateQueries({ queryKey: ['activity_outstandings'] });
  qc.invalidateQueries({ queryKey: ['machine_issue_reports'] });
  qc.invalidateQueries({ queryKey: ['gudang_requests'] });
  qc.invalidateQueries({ queryKey: ['gudang_pr'] });
  qc.invalidateQueries({ queryKey: ['gudang_tx'] });
  qc.invalidateQueries({ queryKey: ['new_item_purchase_requests'] });
  qc.invalidateQueries({ queryKey: ['qr_print_logs'] });
  qc.invalidateQueries({ queryKey: ['lbi_items'] });
  qc.invalidateQueries({ queryKey: ['lbi_item_card_history'] });
  qc.invalidateQueries({ queryKey: ['asset_categories'] });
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
    onSuccess: (savedAssetId, variables) => {
      invalidateAllMachineRelatedQueries(qc);
      const targetId = savedAssetId || variables.asset.id;
      if (targetId && variables.asset.asset_name) {
        useTabStore.getState().syncMachineTabsMetadata({
          id: targetId,
          asset_name: variables.asset.asset_name,
          asset_code: variables.asset.asset_code,
          lokasi: variables.asset.lokasi,
        });
      }
    },
  });
}

export function useDeleteAsset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (assetId: string) => {
      const rpcRes = await supabase.rpc('rpc_delete_asset', { p_asset_id: assetId });
      if (!rpcRes.error) return rpcRes.data as { deleted: boolean; reindexed_count?: number };
      if (rpcRes.error.code !== 'PGRST202' && rpcRes.error.code !== '42883') {
        throw rpcRes.error;
      }
      const { error } = await supabase.from('master_assets').delete().eq('id', assetId);
      if (error) throw error;
      return { deleted: true, reindexed_count: 0 };
    },
    onSuccess: () => {
      invalidateAllMachineRelatedQueries(qc);
    },
  });
}

export function useToggleAssetNumberingMode() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: { assetId: string; mode: EquipmentNumberingMode }) => {
      const { data, error } = await supabase.rpc('rpc_toggle_asset_numbering_mode', {
        p_asset_id: params.assetId,
        p_mode: params.mode,
      });
      if (error) throw error;
      return data as MasterAssetFull;
    },
    onSuccess: (updated) => {
      invalidateAllMachineRelatedQueries(qc);
      if (updated?.id && updated?.asset_name) {
        useTabStore.getState().syncMachineTabsMetadata({
          id: updated.id,
          asset_name: updated.asset_name,
          asset_code: updated.asset_code,
          lokasi: updated.lokasi,
        });
      }
    },
  });
}

export function useMigrateLegacyAssetCodes() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (onlyNonEqp: boolean) => {
      const { data, error } = await supabase.rpc('rpc_migrate_legacy_asset_codes', {
        p_only_non_eqp: onlyNonEqp,
      });
      if (error) throw error;
      return data as { migrated_count: number };
    },
    onSuccess: () => {
      invalidateAllMachineRelatedQueries(qc);
    },
  });
}

// ============================================================================
// 1B. MASTER INISIAL MESIN (`master_machine_initials`)
// ============================================================================
export function useMachineInitials() {
  return useQuery({
    queryKey: ['master_machine_initials'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('master_machine_initials')
        .select('id, keyword_nama_mesin, inisial, keterangan, is_active, created_at, updated_at')
        .order('inisial', { ascending: true })
        .order('keyword_nama_mesin', { ascending: true });
      if (error) {
        if (error.code === '42P01' || error.code === 'PGRST205') return [];
        throw error;
      }
      return (data || []) as MachineInitialRecord[];
    },
  });
}

export function useSaveMachineInitial() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: Partial<MachineInitialRecord> & { id?: string }) => {
      const { data, error } = await supabase.rpc('rpc_save_machine_initial', {
        p_item: payload,
      });
      if (error) throw error;
      return data as MachineInitialRecord;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['master_machine_initials'] });
    },
  });
}

export function useDeleteMachineInitial() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.rpc('rpc_delete_machine_initial', { p_id: id });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['master_machine_initials'] });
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
      let { data, error } = await supabase
        .from('technicians')
        .select(
          `
          id, tech_code, legacy_tek_id, user_id, nama, inisial, jabatan, nik, no_hp,
          divisi, shift_default, status_kepegawaian, tgl_awal, tgl_akhir,
          catatan, foto_path, is_active, updated_at,
          linked_user:users!technicians_user_id_fkey (
            id, username, full_name, role, is_active
          )
        `
        )
        .order('nama', { ascending: true });

      if (error && error.code === '42703') {
        const fallback = await supabase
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
        data = fallback.data as typeof data;
        error = fallback.error;
      }

      if (error) throw error;
      return (data || [])
        .map((row, idx) => ({
          ...row,
          tech_code:
            (row as { tech_code?: string | null }).tech_code ||
            `TEK-${String(idx + 1).padStart(3, '0')}`,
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
      const { id, linked_user: _ignored, tech_code, ...clean } = payload;
      const rpcRes = await supabase.rpc('rpc_save_technician', {
        p_tech: { id, ...clean },
      });
      if (!rpcRes.error) return rpcRes.data;
      if (rpcRes.error.code !== 'PGRST202' && rpcRes.error.code !== '42883') {
        throw rpcRes.error;
      }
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
      const { data, error } = await supabase
        .from('technicians')
        .insert([{ ...clean, legacy_tek_id: tech_code || clean.legacy_tek_id || null }])
        .select()
        .single();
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
      let { data, error } = await supabase
        .from('sparepart_categories')
        .select('id, category_code, kategori, kode_prefix, lacak_stok, urut, is_active')
        .order('urut', { ascending: true })
        .order('kategori', { ascending: true });
      if (error && error.code === '42703') {
        const fallback = await supabase
          .from('sparepart_categories')
          .select('id, kategori, kode_prefix, lacak_stok, urut, is_active')
          .order('urut', { ascending: true })
          .order('kategori', { ascending: true });
        data = fallback.data as typeof data;
        error = fallback.error;
      }
      if (error) throw error;
      return (data || []).map((row, idx) => ({
        ...row,
        category_code:
          (row as { category_code?: string | null }).category_code ||
          `CAT-${String(idx + 1).padStart(2, '0')}`,
      })) as SparepartCategory[];
    },
  });
}

export function useSaveSparepartCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: Partial<SparepartCategory> & { id?: string }) => {
      const { id, category_code: _code, ...rest } = payload;
      const rpcRes = await supabase.rpc('rpc_save_sparepart_category', {
        p_cat: { id, ...rest },
      });
      if (!rpcRes.error) return rpcRes.data;
      if (rpcRes.error.code !== 'PGRST202' && rpcRes.error.code !== '42883') {
        throw rpcRes.error;
      }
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
      let { data, error } = await supabase
        .from('uom_units')
        .select('id, uom_code, kode_satuan, nama_satuan, deskripsi, is_active')
        .order('kode_satuan', { ascending: true });
      if (error && error.code === '42703') {
        const fallback = await supabase
          .from('uom_units')
          .select('id, kode_satuan, nama_satuan, deskripsi, is_active')
          .order('kode_satuan', { ascending: true });
        data = fallback.data as typeof data;
        error = fallback.error;
      }
      if (error) throw error;
      return (data || []).map((row, idx) => ({
        ...row,
        uom_code:
          (row as { uom_code?: string | null }).uom_code ||
          `UOM-${String(idx + 1).padStart(2, '0')}`,
      })) as UomUnit[];
    },
  });
}

export function useSaveUomUnit() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: Partial<UomUnit> & { id?: string }) => {
      const { id, uom_code: _code, ...rest } = payload;
      const rpcRes = await supabase.rpc('rpc_save_uom_unit', {
        p_uom: { id, ...rest },
      });
      if (!rpcRes.error) return rpcRes.data;
      if (rpcRes.error.code !== 'PGRST202' && rpcRes.error.code !== '42883') {
        throw rpcRes.error;
      }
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
      let { data, error } = await supabase
        .from('asset_categories')
        .select('id, category_code, legacy_id, pekerjaan, area, divisi, daftar_mesin, is_active, updated_at')
        .order('pekerjaan', { ascending: true });
      if (error && error.code === '42703') {
        const fallback = await supabase
          .from('asset_categories')
          .select('id, legacy_id, pekerjaan, area, divisi, daftar_mesin, is_active, updated_at')
          .order('pekerjaan', { ascending: true });
        data = fallback.data as typeof data;
        error = fallback.error;
      }
      if (error) throw error;
      return (data || []).map((row, idx) => ({
        ...row,
        category_code:
          (row as { category_code?: string | null }).category_code ||
          `KPK-${String(idx + 1).padStart(2, '0')}`,
      })) as AssetCategory[];
    },
  });
}

export function useSaveAssetCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: Partial<AssetCategory> & { id?: string }) => {
      const { id, category_code: _code, ...rest } = payload;
      const rpcRes = await supabase.rpc('rpc_save_asset_category', {
        p_cat: { id, ...rest },
      });
      if (!rpcRes.error) return rpcRes.data;
      if (rpcRes.error.code !== 'PGRST202' && rpcRes.error.code !== '42883') {
        throw rpcRes.error;
      }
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
      const rpcRes = await supabase.rpc('rpc_save_vendor', {
        p_vendor: { id, ...rest },
      });
      if (!rpcRes.error) return rpcRes.data;
      if (rpcRes.error.code !== 'PGRST202' && rpcRes.error.code !== '42883') {
        throw rpcRes.error;
      }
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
      let { data, error } = await supabase
        .from('tools_master')
        .select('id, id_item, kode_alat, kode_prefix, kode_sku_accurate, nama_alat, kategori, lokasi_simpan, jumlah_total, jumlah_tersedia, kondisi, catatan, is_active, updated_at')
        .order('kode_alat', { ascending: true });
      if (error && error.code === '42703') {
        const fallback = await supabase
          .from('tools_master')
          .select('id, kode_alat, nama_alat, kategori, lokasi_simpan, jumlah_total, jumlah_tersedia, kondisi, catatan, is_active, updated_at')
          .order('kode_alat', { ascending: true });
        data = fallback.data as typeof data;
        error = fallback.error;
      }
      if (error) throw error;
      return (data || []).map((row, idx) => ({
        ...row,
        id_item:
          (row as { id_item?: string | null }).id_item ||
          `TLS-${String(idx + 1).padStart(6, '0')}`,
      })) as ToolMasterRecord[];
    },
  });
}

export function useSaveToolMaster() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: Partial<ToolMasterRecord> & { id?: string }) => {
      const { id, id_item: _idItem, kode_prefix, kode_sku_accurate, ...rest } = payload;
      const rpcRes = await supabase.rpc('rpc_save_tool_master', {
        p_tool: { id, kode_prefix, kode_sku_accurate, ...rest },
      });
      if (!rpcRes.error) return rpcRes.data;
      if (rpcRes.error.code !== 'PGRST202' && rpcRes.error.code !== '42883') {
        throw rpcRes.error;
      }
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

export async function fetchPreviewMasterAutoNumber(
  entity: string,
  scope = ''
): Promise<Record<string, unknown> | null> {
  const { data, error } = await supabase.rpc('rpc_preview_master_autonumber', {
    p_entity: entity,
    p_scope: scope,
  });
  if (error) return null;
  return (data || null) as Record<string, unknown> | null;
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
