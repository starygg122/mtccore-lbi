import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useTabStore } from '../stores/useTabStore';
import { withUploadGuard } from '../stores/useUploadGuardStore';
import { compareRoomCodesNatural } from '../lib/roomCascading';
import { normalizePicMembers, type ActivityUsedPart, type PicMember } from './useMaintenanceQueries';

const DEFAULT_STALE_TIME = 1000 * 60;

export type BagianDept = 'Facility' | 'Machine';
export type CompletionStatus = 'Temporary' | 'Final';
export type TemporarySubStatus = '' | 'Jalan dengan catatan' | 'Not Done';
export type ApprovalStatus = 'Draft' | 'TTD Teknisi' | 'TTD Lengkap' | 'Selesai';
export type SignatureSlotKey =
  | 'teknisi'
  | 'qc'
  | 'user'
  | 'koordinator'
  | 'head_dept'
  | 'plant_manager';

export interface MasterBuildingRecord {
  id: string;
  building_code: string;
  building_name: string;
  facility_group: 'LBI 1' | 'LBI 2' | 'Non-Gedung';
  description: string;
  sort_order: number;
  is_active: boolean;
}

export interface MasterAreaRecord {
  id: string;
  area_code: string;
  system_code?: string | null;
  building_id?: string | null;
  gedung: string;
  area_name: string;
  sort_order: number;
  is_active: boolean;
}

export type RoomLocationType = 'Ruangan' | 'Area';

export interface MasterRoomRecord {
  id: string;
  room_code: string;
  room_name: string;
  location_type?: RoomLocationType;
  parent_building_id?: string | null;
  building_code?: string | null;
  area_id: string | null;
  is_active: boolean;
  master_buildings?: { id: string; building_code: string; building_name: string } | null;
  master_areas?: { area_code: string; gedung: string; area_name: string; building_id?: string | null } | null;
}

export interface MasterActivityTypeRecord {
  id: string;
  name: string;
  is_default: boolean;
  sort_order: number;
  is_active: boolean;
}

export interface ActivityPhotoItem {
  url: string;
  path: string;
  label: string;
}

export interface ActivityToolRow {
  tool_id: string;
  kode_alat: string;
  nama_alat: string;
  qty: number;
  uom: string;
}

export interface QcChecklistItem {
  no: number;
  label: string;
  status: 'OK' | 'Not OK';
  keterangan: string;
}

export interface SignatureEntry {
  name: string;
  path: string;
  url: string;
  signed_at: string;
}

export interface ActivitySignaturesMap {
  teknisi?: SignatureEntry[];
  qc?: SignatureEntry;
  user?: SignatureEntry;
  koordinator?: SignatureEntry;
  head_dept?: SignatureEntry;
  plant_manager?: SignatureEntry;
}

export interface ActivityLogFr43 {
  id: string;
  no_log: number;
  activity_code: string;
  tanggal: string;
  shift: number;
  pic: PicMember[];
  pic_names: string;
  waktu_mulai: string | null;
  waktu_akhir: string | null;
  started_at: string | null;
  finished_at: string | null;
  durasi_menit: number;
  bagian_dept: BagianDept;
  area_id: string | null;
  room_id: string | null;
  room_name: string;
  asset_id: string | null;
  is_non_machine: boolean;
  id_mesin: string;
  nama_mesin: string;
  lokasi: string;
  activity_types: string[];
  planning_text: string;
  issue_text: string;
  issue_photos: ActivityPhotoItem[];
  detail_text: string;
  action_photos: ActivityPhotoItem[];
  result_photos: ActivityPhotoItem[];
  tools_out: ActivityToolRow[];
  tools_in: ActivityToolRow[];
  qc_checklist: QcChecklistItem[];
  part_used: ActivityUsedPart[];
  completion_status: CompletionStatus;
  temporary_sub_status: TemporarySubStatus;
  outstanding_id: string | null;
  parent_activity_id: string | null;
  signatures: ActivitySignaturesMap;
  approval_status: ApprovalStatus;
  status?: string;
  operational_date?: string | null;
  shift_code?: string | null;
  pic_technician_ids?: string[];
  created_by_name: string;
  created_at: string;
  deleted_at?: string | null;
  deleted_by?: string | null;
}

export interface ActivityOutstandingRecord {
  id: string;
  outstanding_code: string;
  status: 'Open' | 'Done';
  temporary_sub_status: 'Jalan dengan catatan' | 'Not Done';
  bagian: BagianDept;
  target_shift: number;
  target_operational_date?: string | null;
  title?: string;
  description?: string;
  source_handover_id?: string | null;
  escalation_status?:
    | 'NONE'
    | 'HANDOVER_NEXT'
    | 'WAITING_ADMIN_RESCHEDULE'
    | 'MISSED'
    | 'RESCHEDULED';
  escalation_reason?: string;
  escalation_action?: string;
  escalated_by?: string | null;
  escalated_by_name?: string;
  escalated_at?: string | null;
  kpi_penalty_flag?: boolean;
  kpi_excused_flag?: boolean;
  missed_at?: string | null;
  assigned_technician_ids?: string[];
  root_activity_id: string | null;
  latest_activity_id: string | null;
  closed_by_activity_id: string | null;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
  deleted_at?: string | null;
  deleted_by?: string | null;
}

export interface TechnicianKpiEventRecord {
  id: string;
  item_type: 'ACTIVITY' | 'WO';
  item_id: string;
  item_code: string;
  operational_date: string;
  shift: number;
  technician_id: string | null;
  user_id: string | null;
  technician_name: string;
  event_type: 'MISSED' | 'EXCUSED_OPER' | 'EXCUSED_RESCHEDULE' | 'COMPLETED';
  kpi_penalty_flag: boolean;
  kpi_score_delta: number;
  reason: string;
  target_next_shift: number | null;
  created_at: string;
}

export interface ActiveHandoverBanner {
  id: string;
  handover_code: string;
  tanggal: string;
  from_shift: number | null;
  to_shift: number | null;
  dari_nama: string;
  catatan: string;
  hal_penting: string;
  target_user_ids: string[];
  outstanding_ids: string[];
  is_auto_generated: boolean;
  is_active_banner: boolean;
  status: 'Menunggu Serah Terima' | 'Diterima';
  created_at: string;
}

export interface ActivityAuditLogRow {
  id: string;
  occurred_at: string;
  user_id: string | null;
  activity_id: string;
  field_changed: string;
  old_value: unknown;
  new_value: unknown;
}

export const DEFAULT_QC_CHECKLIST: QcChecklistItem[] = [
  { no: 1, label: 'Hasil pekerjaan/ perbaikan rapi', status: 'OK', keterangan: '' },
  { no: 2, label: 'Tidak ada oli/ pelumas yang tercecer', status: 'OK', keterangan: '' },
  { no: 3, label: 'Panel listrik pada mesin tertutup rapat', status: 'OK', keterangan: '' },
  { no: 4, label: 'Tidak ada sparepart/tools yang tertinggal (baut, gunting, dll)', status: 'OK', keterangan: '' },
  { no: 5, label: 'Test run berjalan normal setelah perbaikan/preventif', status: 'OK', keterangan: '' },
  { no: 6, label: 'Area setelah perbaikan bersih sesuai standard', status: 'OK', keterangan: '' },
];

function pickSingle<T>(val: T | T[] | null | undefined): T | null {
  if (!val) return null;
  return Array.isArray(val) ? (val[0] ?? null) : val;
}

// ============================================================================
// 1. MASTER BUILDINGS, AREAS, ROOMS & ACTIVITY TYPES
// ============================================================================
const FALLBACK_BUILDINGS: MasterBuildingRecord[] = [
  {
    id: 'fallback-gdg-01',
    building_code: 'GDG-01',
    building_name: 'LBI 1',
    facility_group: 'LBI 1',
    description: 'Gedung Utama Fasilitas LBI 1',
    sort_order: 1,
    is_active: true,
  },
  {
    id: 'fallback-gdg-02',
    building_code: 'GDG-02',
    building_name: 'LBI 2 - Mandu',
    facility_group: 'LBI 2',
    description: 'Gedung Produksi & Utility LBI 2 Area Mandu',
    sort_order: 2,
    is_active: true,
  },
  {
    id: 'fallback-gdg-03',
    building_code: 'GDG-03',
    building_name: 'LBI 2 - Seaweed',
    facility_group: 'LBI 2',
    description: 'Gedung Produksi & Utility LBI 2 Seaweed',
    sort_order: 3,
    is_active: true,
  },
  {
    id: 'fallback-gdg-04',
    building_code: 'GDG-04',
    building_name: 'Non-Gedung / Outdoor',
    facility_group: 'Non-Gedung',
    description: 'Area Luar Gedung, Halaman, WWTP & Sumur',
    sort_order: 4,
    is_active: true,
  },
];

export function useMasterBuildings() {
  return useQuery({
    queryKey: ['master_buildings'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('master_buildings')
        .select('id, building_code, building_name, facility_group, description, sort_order, is_active')
        .order('sort_order', { ascending: true })
        .order('building_code', { ascending: true });
      if (error) {
        if (error.code === '42P01' || error.code === 'PGRST205') {
          return FALLBACK_BUILDINGS;
        }
        throw error;
      }
      return (data && data.length > 0 ? data : FALLBACK_BUILDINGS) as MasterBuildingRecord[];
    },
  });
}

export function useSaveMasterBuilding() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: Partial<MasterBuildingRecord> & { id?: string }) => {
      const { data, error } = await supabase.rpc('rpc_save_master_building', {
        p_building: payload,
      });
      if (error) throw error;
      return data as MasterBuildingRecord;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['master_buildings'] });
      qc.invalidateQueries({ queryKey: ['master_areas'] });
      qc.invalidateQueries({ queryKey: ['master_rooms'] });
    },
  });
}

export function useDeleteMasterBuilding() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.rpc('rpc_delete_master_building', { p_id: id });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['master_buildings'] });
    },
  });
}

export function useMasterAreas() {
  return useQuery({
    queryKey: ['master_areas'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      let { data, error } = await supabase
        .from('master_areas')
        .select('id, area_code, system_code, building_id, gedung, area_name, sort_order, is_active')
        .order('sort_order', { ascending: true });
      if (error && error.code === '42703') {
        const fallback = await supabase
          .from('master_areas')
          .select('id, area_code, gedung, area_name, sort_order, is_active')
          .order('sort_order', { ascending: true });
        data = fallback.data as typeof data;
        error = fallback.error;
      }
      if (error) throw error;
      return (data || []).map((row, idx) => ({
        ...row,
        system_code:
          (row as { system_code?: string | null }).system_code ||
          `ARE-${String(idx + 1).padStart(2, '0')}`,
      })) as MasterAreaRecord[];
    },
  });
}

export function useSaveMasterArea() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: Partial<MasterAreaRecord> & { id?: string }) => {
      const rpcRes = await supabase.rpc('rpc_save_master_area', { p_area: payload });
      if (!rpcRes.error) return rpcRes.data;
      if (rpcRes.error.code !== 'PGRST202' && rpcRes.error.code !== '42883') {
        throw rpcRes.error;
      }
      const { id, system_code: _sc, building_id: _bid, ...rest } = payload;
      const legacyGedung = rest.gedung?.startsWith('LBI 2')
        ? 'LBI 2'
        : rest.gedung?.startsWith('Non-Gedung')
        ? 'Non-Gedung'
        : 'LBI 1';
      if (id) {
        const { error } = await supabase
          .from('master_areas')
          .update({ ...rest, gedung: legacyGedung, updated_at: new Date().toISOString() })
          .eq('id', id);
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from('master_areas')
          .insert([{ ...rest, gedung: legacyGedung }]);
        if (error) throw error;
      }
      return null;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['master_areas'] });
    },
  });
}

export function useDeleteMasterArea() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const rpcRes = await supabase.rpc('rpc_delete_master_area', { p_id: id });
      if (!rpcRes.error) return;
      const { error } = await supabase.from('master_areas').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['master_areas'] });
    },
  });
}

export function useMasterRooms(areaId?: string | null) {
  return useQuery({
    queryKey: ['master_rooms', areaId || 'all'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      let q = supabase
        .from('master_rooms')
        .select(
          `id, room_code, room_name, location_type, parent_building_id, building_code, area_id, is_active,
           master_buildings ( id, building_code, building_name ),
           master_areas ( area_code, gedung, area_name, building_id )`
        )
        .order('room_code', { ascending: true });
      if (areaId) q = q.eq('area_id', areaId);

      let { data, error } = await q;
      if (error && (error.code === '42703' || error.code === 'PGRST200')) {
        let fbQ = supabase
          .from('master_rooms')
          .select(
            `id, room_code, room_name, location_type, parent_building_id, area_id, is_active,
             master_buildings ( id, building_code, building_name ),
             master_areas ( area_code, gedung, area_name, building_id )`
          )
          .order('room_code', { ascending: true });
        if (areaId) fbQ = fbQ.eq('area_id', areaId);
        const fb = await fbQ;
        data = fb.data as typeof data;
        error = fb.error;
      }
      if (error) throw error;

      const normalized = (data || []).map((r) => ({
        ...r,
        location_type:
          (r as { location_type?: RoomLocationType }).location_type === 'Area'
            ? 'Area'
            : 'Ruangan',
        master_buildings: pickSingle(
          (r as { master_buildings?: MasterRoomRecord['master_buildings'] | MasterRoomRecord['master_buildings'][] }).master_buildings
        ),
        master_areas: pickSingle(
          r.master_areas as
            | { area_code: string; gedung: string; area_name: string; building_id?: string | null }
            | { area_code: string; gedung: string; area_name: string; building_id?: string | null }[]
            | null
        ),
      })) as MasterRoomRecord[];

      return normalized.sort(compareRoomCodesNatural);
    },
  });
}

export function useSaveMasterRoom() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (
      payload: Partial<MasterRoomRecord> & { id?: string }
    ): Promise<MasterRoomRecord | null> => {
      const rpcRes = await supabase.rpc('rpc_save_master_room', { p_room: payload });
      if (!rpcRes.error) return (rpcRes.data as MasterRoomRecord) || null;
      if (rpcRes.error.code !== 'PGRST202' && rpcRes.error.code !== '42883') {
        throw rpcRes.error;
      }
      const { id, master_areas: _ma, master_buildings: _mb, ...rest } = payload;
      if (id) {
        const { data, error } = await supabase
          .from('master_rooms')
          .update({ ...rest, updated_at: new Date().toISOString() })
          .eq('id', id)
          .select('id, room_code, room_name, location_type, parent_building_id, building_code, area_id, is_active')
          .single();
        if (error) throw error;
        return (data as MasterRoomRecord) || null;
      } else {
        const { data, error } = await supabase
          .from('master_rooms')
          .insert([rest])
          .select('id, room_code, room_name, location_type, parent_building_id, building_code, area_id, is_active')
          .single();
        if (error) throw error;
        return (data as MasterRoomRecord) || null;
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['master_rooms'] });
      qc.invalidateQueries({ queryKey: ['master_assets_full'] });
      qc.invalidateQueries({ queryKey: ['master_assets'] });
      qc.invalidateQueries({ queryKey: ['pm_qr_monitors'] });
      qc.invalidateQueries({ queryKey: ['master_buildings'] });
    },
  });
}

export function useDeleteMasterRoom() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const rpcRes = await supabase.rpc('rpc_delete_master_room', { p_id: id });
      if (!rpcRes.error) return;
      if (rpcRes.error.code !== 'PGRST202' && rpcRes.error.code !== '42883') {
        throw rpcRes.error;
      }
      const { error } = await supabase.from('master_rooms').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['master_rooms'] });
      qc.invalidateQueries({ queryKey: ['master_assets_full'] });
      qc.invalidateQueries({ queryKey: ['master_assets'] });
      qc.invalidateQueries({ queryKey: ['pm_qr_monitors'] });
      qc.invalidateQueries({ queryKey: ['master_buildings'] });
    },
  });
}

export function useMasterActivityTypes() {
  return useQuery({
    queryKey: ['master_activity_types'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('master_activity_types')
        .select('id, name, is_default, sort_order, is_active')
        .order('sort_order', { ascending: true });
      if (error) throw error;
      return (data || []) as MasterActivityTypeRecord[];
    },
  });
}

export function useSaveMasterActivityType() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: Partial<MasterActivityTypeRecord> & { id?: string }) => {
      if (payload.id) {
        const { id, ...rest } = payload;
        const { error } = await supabase
          .from('master_activity_types')
          .update({ ...rest, updated_at: new Date().toISOString() })
          .eq('id', id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from('master_activity_types').insert([payload]);
        if (error) throw error;
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['master_activity_types'] });
    },
  });
}

// ============================================================================
// 2. ACTIVITY LOGBOOK FR.PMT.43-00 & LINKED CHAIN OUTSTANDING
// ============================================================================
export function useActivityLogsFr43() {
  return useQuery({
    queryKey: ['activity_logs'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('activity_logs')
        .select(
          `
          id, no_log, activity_code, tanggal, shift, pic, pic_names,
          waktu_mulai, waktu_akhir, started_at, finished_at, durasi_menit,
          bagian_dept, area_id, room_id, room_name, asset_id, is_non_machine,
          id_mesin, nama_mesin, lokasi, activity_types, planning_text, issue_text,
          issue_photos, detail_text, action_photos, result_photos, tools_out,
          tools_in, qc_checklist, part_used, completion_status, temporary_sub_status,
          outstanding_id, parent_activity_id, signatures, approval_status,
          status, operational_date, shift_code, pic_technician_ids,
          created_by_name, created_at
        `
        )
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .limit(400);
      if (error) throw error;
      return (data || []).map((r) => ({
        ...r,
        activity_code: r.activity_code || `ACT-#${r.no_log}`,
        pic: normalizePicMembers(r.pic),
        activity_types: Array.isArray(r.activity_types) ? (r.activity_types as string[]) : [],
        issue_photos: Array.isArray(r.issue_photos) ? (r.issue_photos as ActivityPhotoItem[]) : [],
        action_photos: Array.isArray(r.action_photos) ? (r.action_photos as ActivityPhotoItem[]) : [],
        result_photos: Array.isArray(r.result_photos) ? (r.result_photos as ActivityPhotoItem[]) : [],
        tools_out: Array.isArray(r.tools_out) ? (r.tools_out as ActivityToolRow[]) : [],
        tools_in: Array.isArray(r.tools_in) ? (r.tools_in as ActivityToolRow[]) : [],
        qc_checklist: Array.isArray(r.qc_checklist) ? (r.qc_checklist as QcChecklistItem[]) : [],
        part_used: Array.isArray(r.part_used) ? (r.part_used as ActivityUsedPart[]) : [],
        signatures:
          r.signatures && typeof r.signatures === 'object'
            ? (r.signatures as ActivitySignaturesMap)
            : {},
      })) as ActivityLogFr43[];
    },
  });
}

export function useActivityOutstandings() {
  return useQuery({
    queryKey: ['activity_outstandings'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('activity_outstandings')
        .select(
          'id, outstanding_code, status, temporary_sub_status, bagian, target_shift, target_operational_date, title, description, source_handover_id, escalation_status, escalation_reason, escalation_action, escalated_by, escalated_by_name, escalated_at, kpi_penalty_flag, kpi_excused_flag, missed_at, assigned_technician_ids, root_activity_id, latest_activity_id, closed_by_activity_id, closed_at, created_at, updated_at'
        )
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .limit(300);
      if (error) throw error;
      return (data || []) as ActivityOutstandingRecord[];
    },
  });
}

export function useActiveShiftHandoverBanners() {
  return useQuery({
    queryKey: ['shift_handovers_banners'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('shift_handovers')
        .select(
          'id, handover_code, tanggal, from_shift, to_shift, dari_nama, catatan, hal_penting, target_user_ids, outstanding_ids, is_auto_generated, is_active_banner, status, created_at'
        )
        .eq('is_active_banner', true)
        .order('created_at', { ascending: false })
        .limit(50);
      if (error) throw error;
      return (data || []).map((r) => ({
        ...r,
        target_user_ids: Array.isArray(r.target_user_ids) ? (r.target_user_ids as string[]) : [],
        outstanding_ids: Array.isArray(r.outstanding_ids) ? (r.outstanding_ids as string[]) : [],
      })) as ActiveHandoverBanner[];
    },
  });
}

export function useSubmitActivityFr43() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      bagian_dept: BagianDept;
      area_id?: string | null;
      room_id?: string | null;
      room_name?: string;
      asset_id?: string | null;
      is_non_machine: boolean;
      activity_types: string[];
      pic: PicMember[];
      started_at?: string | null;
      finished_at?: string | null;
      planning_text: string;
      issue_text: string;
      issue_photos: ActivityPhotoItem[];
      detail_text: string;
      action_photos: ActivityPhotoItem[];
      result_photos: ActivityPhotoItem[];
      tools_out: ActivityToolRow[];
      tools_in: ActivityToolRow[];
      parts: Array<{ sparepart_id: string; qty: number; satuan?: string; uom_id?: string | null }>;
      completion_status: CompletionStatus;
      temporary_sub_status: TemporarySubStatus;
      outstanding_id?: string | null;
      parent_activity_id?: string | null;
      signatures?: ActivitySignaturesMap;
      qc_checklist?: QcChecklistItem[];
      override_date?: string | null;
      override_shift?: number | null;
    }) => {
      return withUploadGuard(async () => {
        const { data, error } = await supabase.rpc('rpc_submit_activity_fr43', {
          p_bagian_dept: params.bagian_dept,
          p_area_id: params.area_id || null,
          p_room_id: params.room_id || null,
          p_room_name: params.room_name || '',
          p_asset_id: params.asset_id || null,
          p_is_non_machine: params.is_non_machine,
          p_activity_types: params.activity_types,
          p_pic: params.pic,
          p_started_at: params.started_at || null,
          p_finished_at: params.finished_at || null,
          p_planning_text: params.planning_text,
          p_issue_text: params.issue_text,
          p_issue_photos: params.issue_photos,
          p_detail_text: params.detail_text,
          p_action_photos: params.action_photos,
          p_result_photos: params.result_photos,
          p_tools_out: params.tools_out,
          p_tools_in: params.tools_in,
          p_parts: params.parts,
          p_completion_status: params.completion_status,
          p_temporary_sub_status: params.temporary_sub_status,
          p_outstanding_id: params.outstanding_id || null,
          p_parent_activity_id: params.parent_activity_id || null,
          p_signatures: params.signatures || {},
          p_qc_checklist: params.qc_checklist || [],
          p_override_date: params.override_date || null,
          p_override_shift: params.override_shift ?? null,
        });
        if (error) throw error;
        return data as {
          id: string;
          activity_code: string;
          no_log: number;
          outstanding_id: string | null;
          approval_status: ApprovalStatus;
          durasi_menit: number;
        };
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['activity_logs'] });
      qc.invalidateQueries({ queryKey: ['activity_outstandings'] });
      qc.invalidateQueries({ queryKey: ['shift_handovers'] });
      qc.invalidateQueries({ queryKey: ['shift_handovers_banners'] });
      qc.invalidateQueries({ queryKey: ['spareparts'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useSignActivityFr43() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      activity_id: string;
      slot: SignatureSlotKey;
      signer_name: string;
      storage_path: string;
      public_url?: string;
      qc_checklist?: QcChecklistItem[] | null;
    }) => {
      return withUploadGuard(async () => {
        const { data, error } = await supabase.rpc('rpc_sign_activity_fr43', {
          p_activity_id: params.activity_id,
          p_slot: params.slot,
          p_signer_name: params.signer_name,
          p_storage_path: params.storage_path,
          p_public_url: params.public_url || '',
          p_qc_checklist: params.qc_checklist ?? null,
        });
        if (error) throw error;
        return data as { id: string; activity_code: string; approval_status: ApprovalStatus };
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['activity_logs'] });
      qc.invalidateQueries({ queryKey: ['activity_audit_logs'] });
    },
  });
}

export function useOverrideOutstandingShift() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      outstanding_id: string;
      target_shift: number;
      target_user_ids?: string[];
      catatan?: string;
    }) => {
      const { data, error } = await supabase.rpc('rpc_override_outstanding_shift', {
        p_outstanding_id: params.outstanding_id,
        p_target_shift: params.target_shift,
        p_target_user_ids: params.target_user_ids || [],
        p_catatan: params.catatan || '',
      });
      if (error) throw error;
      return data as { outstanding_id: string; target_shift: number; handover_code: string };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['activity_outstandings'] });
      qc.invalidateQueries({ queryKey: ['shift_handovers'] });
      qc.invalidateQueries({ queryKey: ['shift_handovers_banners'] });
      qc.invalidateQueries({ queryKey: ['technician_kpi_events'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useEscalateOutstandingItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      item_type: 'ACTIVITY' | 'WO';
      item_id: string;
      action: 'OPER_NEXT_SHIFT' | 'RESCHEDULE_ADMIN';
      reason: string;
      current_shift?: number;
      operational_date?: string;
    }) => {
      const { data, error } = await supabase.rpc('rpc_escalate_outstanding_item', {
        p_item_type: params.item_type,
        p_item_id: params.item_id,
        p_action: params.action,
        p_reason: params.reason,
        p_current_shift: params.current_shift ?? null,
        p_operational_date: params.operational_date ?? null,
      });
      if (error) throw error;
      return data as {
        item_type: 'ACTIVITY' | 'WO';
        item_id: string;
        item_code: string;
        action: string;
        next_shift: number | null;
        kpi_excused: boolean;
      };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['activity_outstandings'] });
      qc.invalidateQueries({ queryKey: ['work_orders'] });
      qc.invalidateQueries({ queryKey: ['shift_handovers'] });
      qc.invalidateQueries({ queryKey: ['shift_handovers_banners'] });
      qc.invalidateQueries({ queryKey: ['technician_kpi_events'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

let lastMissedSyncAt = 0;

export function useTechnicianKpiEvents(limit = 500) {
  return useQuery({
    queryKey: ['technician_kpi_events', limit],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('technician_kpi_events')
        .select(
          'id, item_type, item_id, item_code, operational_date, shift, technician_id, user_id, technician_name, event_type, kpi_penalty_flag, kpi_score_delta, reason, target_next_shift, created_at'
        )
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error) throw error;
      return (data || []) as TechnicianKpiEventRecord[];
    },
  });
}

export function useSyncMissedOutstandings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (force?: boolean) => {
      const now = Date.now();
      if (!force && now - lastMissedSyncAt < 60_000) {
        return { marked_activity: 0, marked_wo: 0, skipped: true };
      }
      lastMissedSyncAt = now;
      const { data, error } = await supabase.rpc('rpc_sync_missed_outstandings');
      if (error) throw error;
      return data as { marked_activity: number; marked_wo: number; skipped?: boolean };
    },
    onSuccess: (res) => {
      if ((res?.marked_activity || 0) > 0 || (res?.marked_wo || 0) > 0) {
        qc.invalidateQueries({ queryKey: ['activity_outstandings'] });
        qc.invalidateQueries({ queryKey: ['work_orders'] });
        qc.invalidateQueries({ queryKey: ['technician_kpi_events'] });
      }
    },
  });
}

export function useSuperAdminEditActivity() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: { activity_id: string; patch: Record<string, unknown> }) => {
      const { data, error } = await supabase.rpc('rpc_super_admin_edit_activity', {
        p_activity_id: params.activity_id,
        p_patch: params.patch,
      });
      if (error) throw error;
      return data as { id: string; audited: boolean };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['activity_logs'] });
      qc.invalidateQueries({ queryKey: ['activity_audit_logs'] });
    },
  });
}

export function useActivityAuditLogs(activityId?: string | null) {
  return useQuery({
    queryKey: ['activity_audit_logs', activityId || 'all'],
    enabled: Boolean(activityId),
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('activity_audit_logs')
        .select('id, occurred_at, user_id, activity_id, field_changed, old_value, new_value')
        .eq('activity_id', activityId!)
        .order('occurred_at', { ascending: false });
      if (error) throw error;
      return (data || []) as ActivityAuditLogRow[];
    },
  });
}

function getCurrentActorLabel(): string {
  const user = useTabStore.getState().currentUser;
  if (!user) return 'Admin';
  if (user.full_name && user.username) return `${user.full_name} (${user.username})`;
  return user.full_name || user.username || user.id;
}

/**
 * Soft delete item Outstanding Activity (eksklusif Admin & Super Admin; dijaga RLS + trigger audit_logs).
 */
export function useDeleteActivityOutstanding() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (outstandingId: string) => {
      const { error } = await supabase
        .from('activity_outstandings')
        .update({
          deleted_at: new Date().toISOString(),
          deleted_by: getCurrentActorLabel(),
        })
        .eq('id', outstandingId);
      if (error) throw error;
      return outstandingId;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['activity_outstandings'] });
      qc.invalidateQueries({ queryKey: ['activity_outstandings_deleted'] });
      qc.invalidateQueries({ queryKey: ['activity_logs'] });
      qc.invalidateQueries({ queryKey: ['shift_handovers'] });
      qc.invalidateQueries({ queryKey: ['technician_kpi_events'] });
      qc.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

/**
 * Daftar Data Terhapus Outstanding Activity (khusus Super Admin).
 */
export function useDeletedActivityOutstandings(enabled = false) {
  return useQuery({
    queryKey: ['activity_outstandings_deleted'],
    enabled,
    staleTime: 1000 * 60,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('activity_outstandings')
        .select(
          'id, outstanding_code, status, temporary_sub_status, bagian, target_shift, target_operational_date, title, description, source_handover_id, escalation_status, escalation_reason, escalation_action, escalated_by, escalated_by_name, escalated_at, kpi_penalty_flag, kpi_excused_flag, missed_at, assigned_technician_ids, root_activity_id, latest_activity_id, closed_by_activity_id, closed_at, created_at, updated_at, deleted_at, deleted_by'
        )
        .not('deleted_at', 'is', null)
        .order('deleted_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      return (data || []) as ActivityOutstandingRecord[];
    },
  });
}

/**
 * Pulihkan (Restore) item Outstanding Activity yang ter-soft delete (khusus Super Admin).
 */
export function useRestoreActivityOutstanding() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (outstandingId: string) => {
      const { error } = await supabase
        .from('activity_outstandings')
        .update({
          deleted_at: null,
          deleted_by: null,
        })
        .eq('id', outstandingId);
      if (error) throw error;
      return outstandingId;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['activity_outstandings'] });
      qc.invalidateQueries({ queryKey: ['activity_outstandings_deleted'] });
      qc.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

/**
 * Soft delete baris History Logbook Activity (eksklusif Admin & Super Admin; dijaga RLS + trigger audit_logs).
 */
export function useDeleteActivityLogFr43() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (activityId: string) => {
      const { error } = await supabase
        .from('activity_logs')
        .update({
          deleted_at: new Date().toISOString(),
          deleted_by: getCurrentActorLabel(),
        })
        .eq('id', activityId);
      if (error) throw error;
      return activityId;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['activity_logs'] });
      qc.invalidateQueries({ queryKey: ['activity_logs_deleted'] });
      qc.invalidateQueries({ queryKey: ['activity_outstandings'] });
      qc.invalidateQueries({ queryKey: ['shift_handovers'] });
      qc.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

/**
 * Daftar Data Terhapus History Logbook Activity (khusus Super Admin).
 */
export function useDeletedActivityLogsFr43(enabled = false) {
  return useQuery({
    queryKey: ['activity_logs_deleted'],
    enabled,
    staleTime: 1000 * 60,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('activity_logs')
        .select(
          `
          id, no_log, activity_code, tanggal, shift, pic, pic_names,
          waktu_mulai, waktu_akhir, started_at, finished_at, durasi_menit,
          bagian_dept, area_id, room_id, room_name, asset_id, is_non_machine,
          id_mesin, nama_mesin, lokasi, activity_types, planning_text, issue_text,
          issue_photos, detail_text, action_photos, result_photos, tools_out,
          tools_in, qc_checklist, part_used, completion_status, temporary_sub_status,
          outstanding_id, parent_activity_id, signatures, approval_status,
          status, operational_date, shift_code, pic_technician_ids,
          created_by_name, created_at, deleted_at, deleted_by
        `
        )
        .not('deleted_at', 'is', null)
        .order('deleted_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      return (data || []).map((r) => ({
        ...r,
        activity_code: r.activity_code || `ACT-#${r.no_log}`,
        pic: normalizePicMembers(r.pic),
        activity_types: Array.isArray(r.activity_types) ? (r.activity_types as string[]) : [],
        issue_photos: Array.isArray(r.issue_photos) ? (r.issue_photos as ActivityPhotoItem[]) : [],
        action_photos: Array.isArray(r.action_photos) ? (r.action_photos as ActivityPhotoItem[]) : [],
        result_photos: Array.isArray(r.result_photos) ? (r.result_photos as ActivityPhotoItem[]) : [],
        tools_out: Array.isArray(r.tools_out) ? (r.tools_out as ActivityToolRow[]) : [],
        tools_in: Array.isArray(r.tools_in) ? (r.tools_in as ActivityToolRow[]) : [],
        qc_checklist: Array.isArray(r.qc_checklist) ? (r.qc_checklist as QcChecklistItem[]) : [],
        part_used: Array.isArray(r.part_used) ? (r.part_used as ActivityUsedPart[]) : [],
        signatures:
          r.signatures && typeof r.signatures === 'object'
            ? (r.signatures as ActivitySignaturesMap)
            : {},
      })) as ActivityLogFr43[];
    },
  });
}

/**
 * Pulihkan (Restore) baris History Logbook Activity yang ter-soft delete (khusus Super Admin).
 */
export function useRestoreActivityLogFr43() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (activityId: string) => {
      const { error } = await supabase
        .from('activity_logs')
        .update({
          deleted_at: null,
          deleted_by: null,
        })
        .eq('id', activityId);
      if (error) throw error;
      return activityId;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['activity_logs'] });
      qc.invalidateQueries({ queryKey: ['activity_logs_deleted'] });
      qc.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}
