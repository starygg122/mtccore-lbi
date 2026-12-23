import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { withUploadGuard } from '../stores/useUploadGuardStore';
import type { ShiftRuleConfig } from '../store/useShiftSessionStore';
import type { PicMember, WoPriority, WoStatus } from './useMaintenanceQueries';

const DEFAULT_STALE_TIME = 1000 * 60 * 5;

export type MasterSignatureRoleCategory =
  | 'Pemohon'
  | 'Head Dept'
  | 'Teknisi'
  | 'QC'
  | 'User'
  | 'Koor Maintenance';

export const MASTER_SIGNATURE_ROLE_CATEGORIES: MasterSignatureRoleCategory[] = [
  'Pemohon',
  'Head Dept',
  'Teknisi',
  'QC',
  'User',
  'Koor Maintenance',
];

export interface MasterSignatureRecord {
  id: string;
  full_name: string;
  department: string;
  role_category: MasterSignatureRoleCategory;
  signature_url: string;
  storage_path: string;
  is_active: boolean;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface WoHygieneItemTemplate {
  id: string;
  label: string;
  default_value: 'yes' | 'no';
  order: number;
  separated?: boolean;
}

export interface WoSignatureSlotTemplate {
  key: string;
  label: string;
  role_category: MasterSignatureRoleCategory;
  required: boolean;
  allow_skip: boolean;
  multi: boolean;
  max_signers?: number;
  show_dept_sublabel?: boolean;
  order: number;
}

export interface WoFormTemplateSnapshot {
  doc_number: string;
  revision: string;
  title: string;
  hygiene_items: WoHygieneItemTemplate[];
  request_signature_slots: WoSignatureSlotTemplate[];
  handover_signature_slots: WoSignatureSlotTemplate[];
  version?: number;
}

export interface WoFormTemplateRecord extends WoFormTemplateSnapshot {
  id: string;
  template_code: string;
  is_active: boolean;
  version: number;
  updated_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface WoPhotoItem {
  slot:
    | 'foto_1'
    | 'foto_2'
    | 'before_1'
    | 'before_2'
    | 'action_1'
    | 'action_2'
    | 'after_1'
    | 'after_2';
  url: string;
  path: string;
  caption: string;
}

export interface WoHygieneAnswer {
  id: string;
  label: string;
  value: 'yes' | 'no' | '';
  separated?: boolean;
}

export interface WoSingleSignatureData {
  name: string;
  department?: string;
  signature_url: string;
  storage_path: string;
  master_signature_id?: string | null;
  status: 'Signed' | 'Pending' | 'N/A';
  signed_at?: string;
}

export interface WoMultiSignatureData {
  signers: Array<{
    name: string;
    department?: string;
    signature_url: string;
    storage_path: string;
    master_signature_id?: string | null;
  }>;
  status: 'Signed' | 'Pending';
}

export type WoRequestSignaturesMap = Record<string, WoSingleSignatureData>;

export interface WoHandoverSignaturesMap {
  teknisi?: WoMultiSignatureData;
  qc?: WoSingleSignatureData;
  user?: WoSingleSignatureData;
  koor_mtc?: WoSingleSignatureData;
  [key: string]: WoSingleSignatureData | WoMultiSignatureData | undefined;
}

export const DEFAULT_FR_PMT_13_TEMPLATE: WoFormTemplateSnapshot = {
  doc_number: 'FR.PMT.13',
  revision: '01 (05-08-2025)',
  title: 'WORK ORDER & HYGIENE CLEARENCE CHECKLIST',
  version: 1,
  hygiene_items: [
    { id: 'hasil_kerja', label: 'Hasil kerja :', default_value: 'yes', order: 1, separated: true },
    { id: 'kondisi_alat', label: 'Kondisi alat setelah diperbaiki :', default_value: 'yes', order: 2 },
    { id: 'debu_tertinggal', label: 'Adakah debu tertinggal', default_value: 'no', order: 3 },
    { id: 'oli_tertinggal', label: 'Adakah oli tertinggal', default_value: 'no', order: 4 },
    { id: 'chemical_tertinggal', label: 'Adakah chemical tertinggal', default_value: 'no', order: 5 },
    { id: 'sparepart_tertinggal', label: 'Adakah spare part tertinggal', default_value: 'no', order: 6 },
    { id: 'peralatan_tertinggal', label: 'Peralatan tertinggal', default_value: 'no', order: 7 },
    { id: 'tempat_berantakan', label: 'Tempat kerja berantakan', default_value: 'no', order: 8 },
  ],
  request_signature_slots: [
    {
      key: 'pemohon',
      label: 'Divisi Pemohon',
      role_category: 'Pemohon',
      required: true,
      allow_skip: false,
      multi: false,
      show_dept_sublabel: true,
      order: 1,
    },
    {
      key: 'head_dept',
      label: 'Head Dept',
      role_category: 'Head Dept',
      required: false,
      allow_skip: true,
      multi: false,
      order: 2,
    },
    {
      key: 'koor_mtc',
      label: 'Maintenance',
      role_category: 'Koor Maintenance',
      required: false,
      allow_skip: true,
      multi: false,
      order: 3,
    },
  ],
  handover_signature_slots: [
    {
      key: 'teknisi',
      label: 'Teknisi',
      role_category: 'Teknisi',
      required: true,
      allow_skip: false,
      multi: true,
      max_signers: 3,
      order: 1,
    },
    {
      key: 'qc',
      label: 'QC',
      role_category: 'QC',
      required: false,
      allow_skip: true,
      multi: false,
      order: 2,
    },
    {
      key: 'user',
      label: 'User',
      role_category: 'User',
      required: false,
      allow_skip: true,
      multi: false,
      order: 3,
    },
    {
      key: 'koor_mtc',
      label: 'Koor Maintenance',
      role_category: 'Koor Maintenance',
      required: false,
      allow_skip: true,
      multi: false,
      order: 4,
    },
  ],
};

export function resolveSignaturePublicUrl(pathOrUrl?: string | null): string {
  if (!pathOrUrl) return '';
  const clean = pathOrUrl.trim();
  if (!clean) return '';
  if (clean.startsWith('data:image/') || clean.startsWith('http://') || clean.startsWith('https://')) {
    return clean;
  }
  return supabase.storage.from('cmms-signatures').getPublicUrl(clean).data.publicUrl;
}

/**
 * Auto-detect shift (1 / 2 / 3) berdasarkan jam input (HH:mm) menggunakan aturan shift_rules_config
 * atau fallback default pabrik: Shift 1 (07:00-14:59), Shift 2 (15:00-22:59), Shift 3 (23:00-06:59).
 */
export function detectShiftFromTime(hhmm: string, rules?: ShiftRuleConfig[]): 1 | 2 | 3 {
  const parts = String(hhmm || '08:00').slice(0, 5).split(':');
  const h = Number(parts[0]) || 0;
  const m = Number(parts[1]) || 0;
  const mins = h * 60 + m;

  const toMins = (t?: string, fallback = 0) => {
    if (!t) return fallback;
    const p = t.slice(0, 5).split(':');
    return (Number(p[0]) || 0) * 60 + (Number(p[1]) || 0);
  };

  const r1 = rules?.find((r) => r.shift_code === 'SHIFT_1');
  const r2 = rules?.find((r) => r.shift_code === 'SHIFT_2');
  const r3 = rules?.find((r) => r.shift_code === 'SHIFT_3');

  const s1Start = toMins(r1?.work_start, 7 * 60);
  const s2Start = toMins(r2?.work_start, 15 * 60);
  const s3Start = toMins(r3?.work_start, 23 * 60);

  if (mins >= s1Start && mins < s2Start) return 1;
  if (mins >= s2Start && mins < s3Start) return 2;
  return 3;
}

export function formatIndonesianFullDate(isoDate?: string | null, withWeekday = true): string {
  if (!isoDate) return '-';
  const m = String(isoDate).match(/^(\d{4})-(\d{2})-(\d{2})/);
  const dt = m
    ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
    : new Date(isoDate);
  if (Number.isNaN(dt.getTime())) return String(isoDate);
  return dt.toLocaleDateString('id-ID', {
    ...(withWeekday ? { weekday: 'long' as const } : {}),
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

export function getWoPendingSignatureLabels(wo: {
  status?: string;
  qc_status?: string;
  user_status?: string;
  koor_mtc_status?: string;
  handover_signatures?: WoHandoverSignaturesMap | null;
}): string[] {
  const missing: string[] = [];
  const hs = wo.handover_signatures || {};
  const qcStatus = hs.qc?.status || wo.qc_status || 'Pending';
  const userStatus = hs.user?.status || wo.user_status || 'Pending';
  const koorStatus = hs.koor_mtc?.status || wo.koor_mtc_status || 'Pending';

  if (qcStatus === 'Pending') missing.push('Pending QC');
  if (userStatus === 'Pending') missing.push('Pending User');
  if (koorStatus === 'Pending') missing.push('Pending Koor MTC');
  return missing;
}

// ============================================================================
// 1. MASTER SIGNATURES QUERIES & MUTATIONS
// ============================================================================
export function useMasterSignatures(includeInactive = false) {
  return useQuery({
    queryKey: ['master_signatures', includeInactive ? 'all' : 'active'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      let query = supabase
        .from('master_signatures')
        .select('id, full_name, department, role_category, signature_url, storage_path, is_active, created_by, created_at, updated_at')
        .order('role_category', { ascending: true })
        .order('full_name', { ascending: true });
      if (!includeInactive) {
        query = query.eq('is_active', true);
      }
      const { data, error } = await query;
      if (error) throw error;
      return (data || []) as MasterSignatureRecord[];
    },
  });
}

export function useCreateMasterSignature() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      full_name: string;
      department: string;
      role_category: MasterSignatureRoleCategory;
      signature_url: string;
      storage_path?: string;
    }) => {
      const { data, error } = await supabase
        .from('master_signatures')
        .insert({
          full_name: params.full_name.trim(),
          department: params.department.trim(),
          role_category: params.role_category,
          signature_url: params.signature_url.trim(),
          storage_path: (params.storage_path || '').trim(),
          is_active: true,
        })
        .select()
        .single();
      if (error) throw error;
      return data as MasterSignatureRecord;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['master_signatures'] });
    },
  });
}

export function useUpdateMasterSignature() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      id: string;
      full_name?: string;
      department?: string;
      role_category?: MasterSignatureRoleCategory;
      signature_url?: string;
      storage_path?: string;
      is_active?: boolean;
    }) => {
      const payload: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (params.full_name !== undefined) payload.full_name = params.full_name.trim();
      if (params.department !== undefined) payload.department = params.department.trim();
      if (params.role_category !== undefined) payload.role_category = params.role_category;
      if (params.signature_url !== undefined) payload.signature_url = params.signature_url.trim();
      if (params.storage_path !== undefined) payload.storage_path = params.storage_path.trim();
      if (params.is_active !== undefined) payload.is_active = params.is_active;

      const { data, error } = await supabase
        .from('master_signatures')
        .update(payload)
        .eq('id', params.id)
        .select()
        .single();
      if (error) throw error;
      return data as MasterSignatureRecord;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['master_signatures'] });
    },
  });
}

export function useDeleteMasterSignature() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('master_signatures').delete().eq('id', id);
      if (error) throw error;
      return id;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['master_signatures'] });
    },
  });
}

// ============================================================================
// 2. WO FORM TEMPLATE QUERIES & MUTATIONS
// ============================================================================
export function useWoFormTemplate(templateCode = 'FR.PMT.13') {
  return useQuery({
    queryKey: ['wo_form_templates', templateCode],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('wo_form_templates')
        .select('*')
        .eq('template_code', templateCode)
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        return {
          id: 'default',
          template_code: templateCode,
          is_active: true,
          version: 1,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          ...DEFAULT_FR_PMT_13_TEMPLATE,
        } as WoFormTemplateRecord;
      }
      return data as WoFormTemplateRecord;
    },
  });
}

export function useSaveWoFormTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      template_code?: string;
      doc_number: string;
      revision: string;
      title: string;
      hygiene_items: WoHygieneItemTemplate[];
      request_signature_slots: WoSignatureSlotTemplate[];
      handover_signature_slots: WoSignatureSlotTemplate[];
      nextVersion: number;
    }) => {
      const code = params.template_code || 'FR.PMT.13';
      const { data, error } = await supabase
        .from('wo_form_templates')
        .upsert(
          {
            template_code: code,
            doc_number: params.doc_number.trim(),
            revision: params.revision.trim(),
            title: params.title.trim(),
            hygiene_items: params.hygiene_items,
            request_signature_slots: params.request_signature_slots,
            handover_signature_slots: params.handover_signature_slots,
            version: params.nextVersion,
            is_active: true,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'template_code' }
        )
        .select()
        .single();
      if (error) throw error;
      return data as WoFormTemplateRecord;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['wo_form_templates'] });
    },
  });
}

// ============================================================================
// 3. FR.PMT.13 ATOMIC WO RPC MUTATIONS
// ============================================================================
export function useCreateWorkOrderFr13() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      asset_id?: string | null;
      objek_non_mesin?: string;
      departemen?: string;
      lokasi_wo?: string;
      priority: WoPriority;
      problem_description: string;
      target_selesai?: string | null;
      sumber?: string;
      request_date?: string | null;
      request_time?: string;
      request_shift?: number | null;
      request_photos: WoPhotoItem[];
      request_signatures: WoRequestSignaturesMap;
      assigned_technician_id?: string | null;
      multi_pic?: PicMember[];
      template_snapshot?: WoFormTemplateSnapshot | null;
      target_shift?: number;
    }) => {
      return withUploadGuard(async () => {
        const { data, error } = await supabase.rpc('rpc_create_work_order_fr13', {
          p_asset_id: params.asset_id || null,
          p_objek_non_mesin: params.objek_non_mesin || '',
          p_departemen: params.departemen || 'Produksi',
          p_lokasi_wo: params.lokasi_wo || '',
          p_priority: params.priority,
          p_problem_description: params.problem_description,
          p_target_selesai: params.target_selesai || null,
          p_sumber: params.sumber || 'Manual',
          p_request_date: params.request_date || null,
          p_request_time: params.request_time || '',
          p_request_shift: params.request_shift ?? null,
          p_request_photos: params.request_photos,
          p_request_signatures: params.request_signatures,
          p_assigned_technician_id: params.assigned_technician_id || null,
          p_multi_pic: params.multi_pic || [],
          p_template_snapshot: params.template_snapshot || null,
          p_target_shift: params.target_shift ?? 0,
        });
        if (error) throw error;
        return data as { id: string; wo_number: string; status: WoStatus; target_shift?: number };
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['work_orders'] });
      qc.invalidateQueries({ queryKey: ['wo_signatures'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useCompleteWoFr13() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      wo_id: string;
      action_taken: string;
      penyebab?: string;
      detail_penyebab?: string;
      rca?: string;
      downtime_override?: number | null;
      execution_date?: string | null;
      execution_team?: string;
      execution_photos: WoPhotoItem[];
      hygiene_checklist: WoHygieneAnswer[];
      parts: Array<{ sparepart_id: string; qty: number; satuan?: string; uom_id?: string | null }>;
      handover_signatures: WoHandoverSignaturesMap;
      outstanding_shift?: number | null;
    }) => {
      return withUploadGuard(async () => {
        const { data, error } = await supabase.rpc('rpc_complete_wo_fr13', {
          p_wo_id: params.wo_id,
          p_action_taken: params.action_taken,
          p_penyebab: params.penyebab || '',
          p_detail_penyebab: params.detail_penyebab || '',
          p_rca: params.rca || '',
          p_downtime_override: params.downtime_override ?? null,
          p_execution_date: params.execution_date || null,
          p_execution_team: params.execution_team || '',
          p_execution_photos: params.execution_photos,
          p_hygiene_checklist: params.hygiene_checklist,
          p_parts: params.parts,
          p_handover_signatures: params.handover_signatures,
          p_outstanding_shift: params.outstanding_shift ?? null,
        });
        if (error) throw error;
        return data as {
          wo_number: string;
          status: WoStatus;
          outstanding_shift: number | null;
          menit_kerja: number;
          menit_tunggu: number;
        };
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['work_orders'] });
      qc.invalidateQueries({ queryKey: ['spareparts'] });
      qc.invalidateQueries({ queryKey: ['wo_signatures'] });
      qc.invalidateQueries({ queryKey: ['technician_kpi_events'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useCompleteWoPendingSignatures() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      wo_id: string;
      handover_signatures: WoHandoverSignaturesMap;
    }) => {
      return withUploadGuard(async () => {
        const { data, error } = await supabase.rpc('rpc_complete_wo_pending_signatures', {
          p_wo_id: params.wo_id,
          p_handover_signatures: params.handover_signatures,
        });
        if (error) throw error;
        return data as {
          wo_number: string;
          status: WoStatus;
          qc_status: string;
          user_status: string;
          koor_mtc_status: string;
        };
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['work_orders'] });
      qc.invalidateQueries({ queryKey: ['wo_signatures'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}
