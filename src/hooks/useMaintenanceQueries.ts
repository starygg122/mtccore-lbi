import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useTabStore } from '../stores/useTabStore';
import { withUploadGuard } from '../stores/useUploadGuardStore';
import {
  normalizePmFrequency,
  stripLegacyPmFrequencyTag,
  type PmCanonicalFrequency,
  type PmFrequencyValue,
} from '../constants/pmFrequencies';
import type {
  WoFormTemplateSnapshot,
  WoHandoverSignaturesMap,
  WoHygieneAnswer,
  WoPhotoItem,
  WoRequestSignaturesMap,
} from './useWoFr13Queries';

const DEFAULT_STALE_TIME = 1000 * 60 * 5;

export type WoStatus =
  | 'Approval'
  | 'Open'
  | 'In Progress'
  | 'Waiting Part'
  | 'Kurang TTD'
  | 'Done'
  | 'Verified'
  | 'Cancelled'
  | 'DRAFT'
  | 'SUBMITTED';

export type WoPriority = 'Low' | 'Medium' | 'High' | 'Critical';

export interface PicMember {
  id: string;
  nama: string;
}

/**
 * Menormalkan array PIC / multi_pic dari database agar aman jika berisi string polos,
 * null, atau objek legacy dengan key `name` / `full_name`.
 */
export function normalizePicMembers(raw: unknown): PicMember[] {
  if (!Array.isArray(raw)) return [];
  const result: PicMember[] = [];
  for (const item of raw) {
    if (!item) continue;
    if (typeof item === 'string') {
      const nama = item.trim();
      if (nama) result.push({ id: '', nama });
      continue;
    }
    if (typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      const id = typeof rec.id === 'string' ? rec.id : rec.id != null ? String(rec.id) : '';
      const rawNama = rec.nama ?? rec.full_name ?? rec.name ?? '';
      const nama = typeof rawNama === 'string' ? rawNama.trim() : String(rawNama || '').trim();
      if (id || nama) result.push({ id, nama });
    }
  }
  return result;
}

export interface WorkOrderPartItem {
  id: string;
  work_order_id: string;
  sparepart_id: string;
  part_code: string;
  part_name: string;
  unit: string;
  uom_id?: string | null;
  conversion_factor?: number;
  qty_base?: number;
  qty: number;
  unit_price: number;
  created_at: string;
}

export interface WorkOrderV4 {
  id: string;
  wo_number: string;
  asset_id: string | null;
  objek_non_mesin: string;
  departemen: string;
  lokasi_wo: string;
  sumber: string | null;
  laporan_id: string | null;
  priority: WoPriority;
  status: WoStatus;
  problem_description: string;
  action_taken: string;
  penyebab: string;
  detail_penyebab: string;
  rca: string;
  target_selesai: string | null;
  assigned_technician_id: string | null;
  multi_pic: PicMember[];
  menit_kerja: number;
  t_segmen: string | null;
  menit_tunggu: number;
  t_tunggu: string | null;
  downtime_minutes: number;
  foto_before_path: string;
  foto_before_url: string;
  foto_after_path: string;
  foto_after_url: string;
  qc_status: 'Pending' | 'Signed' | 'N/A';
  qc_name: string;
  user_status: 'Pending' | 'Signed' | 'N/A';
  user_name: string;
  koor_mtc_status?: 'Pending' | 'Signed' | 'N/A';
  koor_mtc_name?: string;
  rejected_reason: string;
  sparepart_id: string | null;
  sparepart_qty: number;
  created_at: string;
  approved_at: string | null;
  completed_at: string | null;
  verified_at: string | null;
  request_date?: string | null;
  request_time?: string;
  request_shift?: number | null;
  request_photos?: WoPhotoItem[];
  execution_date?: string | null;
  execution_team?: string;
  execution_photos?: WoPhotoItem[];
  hygiene_checklist?: WoHygieneAnswer[];
  request_signatures?: WoRequestSignaturesMap;
  handover_signatures?: WoHandoverSignaturesMap;
  outstanding_shift?: number | null;
  template_snapshot?: WoFormTemplateSnapshot | null;
  operational_date?: string | null;
  shift_code?: string | null;
  pic_technician_ids?: string[];
  target_shift?: number;
  target_operational_date?: string | null;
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
  master_assets?: { asset_code: string; asset_name: string; facility: string; lokasi: string } | null;
  technician?: { full_name: string } | null;
  work_order_parts?: WorkOrderPartItem[];
}

export interface DigitalSignatureRow {
  id: string;
  modul: string;
  ref_code: string;
  ref_uuid: string | null;
  jenis: string;
  signer_name: string;
  storage_path: string;
  signed_at: string;
}

export type AmpOeCategory = 'A' | 'M' | 'P' | 'O' | 'E';

export interface ActivityUsedPart {
  sparepart_id: string;
  part_code: string;
  part_name: string;
  unit: string;
  qty: number;
}

export interface ActivityLogRecord {
  id: string;
  no_log: number;
  tahun: number;
  tanggal: string;
  shift: number;
  pic: PicMember[];
  pic_names: string;
  waktu_mulai: string | null;
  waktu_akhir: string | null;
  durasi_menit: number;
  jenis_pekerjaan: string;
  gedung: string;
  bagian: string;
  lokasi: string;
  asset_id: string | null;
  id_mesin: string;
  nama_mesin: string;
  kategori_ampoe: AmpOeCategory;
  part_problems: string;
  problems: string;
  why_root_cause: string;
  do_action: string;
  cara_penanganan: string;
  penyebab: string;
  status: 'Open' | 'In Progress' | 'Selesai' | 'Pending';
  part_used: ActivityUsedPart[];
  work_order_id: string | null;
  no_wo: string;
  foto_path: string;
  foto_url: string;
  created_by_name: string;
  created_at: string;
}

export interface ShiftHandoverRecord {
  id: string;
  handover_code: string;
  tanggal: string;
  shift: number;
  nama_shift: string;
  dari_nama: string;
  dari_username: string;
  catatan: string;
  hal_penting: string;
  ringkasan_json: Record<string, unknown>;
  diterima_oleh: string;
  diterima_username: string;
  diterima_pada: string | null;
  catatan_terima: string;
  status: 'Menunggu Serah Terima' | 'Diterima';
  created_at: string;
}

export type PmFrequency = PmFrequencyValue;

export type PmChecklistInputType = 'ok_ng' | 'ok_ng_nilai' | 'angka' | 'teks';

export function stripLegacyFrequencyTag(catatan?: string | null): string {
  return stripLegacyPmFrequencyTag(catatan);
}

export function normalizePmFrequencyLabel(
  rawFreq?: string | null,
  catatan?: string | null
): PmCanonicalFrequency {
  return normalizePmFrequency(rawFreq, catatan);
}

export interface PmPlanRecord {
  id: string;
  plan_code: string;
  asset_id: string | null;
  lokasi: string;
  mesin: string;
  frekuensi: PmFrequency;
  hari_pelaksanaan: string;
  mulai_plan: string | null;
  akhir_plan: string | null;
  catatan: string;
  wajib_foto?: boolean;
  pm_items_enabled?: boolean;
  is_active: boolean;
  is_deleted?: boolean;
  deleted_at?: string | null;
  last_rescheduled_by_name?: string;
  last_rescheduled_at?: string | null;
  last_rescheduled_note?: string;
  updated_at: string;
}

export interface PmChecklistAnswer {
  urutan?: number;
  template_id?: string | null;
  kode: string;
  pertanyaan: string;
  parameter_standar?: string;
  tipe: PmChecklistInputType;
  satuan: string;
  status: 'OK' | 'NG' | '';
  nilai?: string;
  ada_temuan?: boolean;
  catatan?: string;
  wajib_foto?: boolean;
  foto_path?: string;
  foto_url?: string;
}

export interface PmHistoryRecord {
  id: string;
  history_code: string;
  plan_id: string | null;
  plan_code?: string;
  asset_id: string | null;
  lokasi: string;
  mesin: string;
  tanggal: string;
  jam_pelaksanaan?: string;
  shift: number;
  teknisi_1: string;
  teknisi_2: string;
  teknisi_3: string;
  pelaksana_names?: string[];
  frekuensi: string;
  masuk_periode: string;
  catatan: string;
  hasil: 'Normal' | 'Ada Temuan NG' | 'Perlu Tindak Lanjut';
  detail_cek: PmChecklistAnswer[];
  foto_path: string;
  foto_url: string;
  work_order_id: string | null;
  no_wo: string;
  status?: 'DRAFT' | 'SUBMITTED';
  operational_date?: string | null;
  shift_code?: string | null;
  pic_technician_ids?: string[];
  is_quick_mode?: boolean;
  created_by_name: string;
  created_at: string;
  edited_by?: string | null;
  edited_by_name?: string;
  edited_at?: string | null;
  edit_reason?: string;
}

/**
 * Normalisasi daftar nama teknisi pelaksana PM agar kompatibel dengan
 * data lama (`teknisi_1..3` / single string koma) maupun data baru (`pelaksana_names` array).
 */
export function getPmHistoryTechnicians(
  h: Pick<PmHistoryRecord, 'pelaksana_names' | 'teknisi_1' | 'teknisi_2' | 'teknisi_3'>
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];

  const pushRaw = (raw: string | null | undefined) => {
    const clean = String(raw || '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  };

  if (Array.isArray(h.pelaksana_names) && h.pelaksana_names.length > 0) {
    for (const n of h.pelaksana_names) pushRaw(n);
  }
  if (out.length === 0) {
    for (const raw of [h.teknisi_1, h.teknisi_2, h.teknisi_3]) {
      const str = String(raw || '').trim();
      if (!str) continue;
      if (str.includes(',')) {
        for (const part of str.split(',')) pushRaw(part);
      } else {
        pushRaw(str);
      }
    }
  }
  return out;
}

export function formatPmHistoryTechnicians(
  h: Pick<
    PmHistoryRecord,
    'pelaksana_names' | 'teknisi_1' | 'teknisi_2' | 'teknisi_3' | 'created_by_name'
  >,
  fallback = '—'
): string {
  const list = getPmHistoryTechnicians(h);
  if (list.length > 0) return list.join(', ');
  if (h.created_by_name && h.created_by_name.trim()) return h.created_by_name.trim();
  return fallback;
}

export interface PmChecklistTemplate {
  id: string;
  kode: string;
  mesin_kunci: string;
  asset_id: string | null;
  frekuensi: PmFrequency;
  urutan: number;
  pertanyaan: string;
  parameter_standar: string;
  tipe: PmChecklistInputType;
  satuan: string;
  wajib_foto: boolean;
  is_active: boolean;
}

export interface PmScheduleRevision {
  id: string;
  revision_code: string;
  plan_id: string | null;
  asset_id: string | null;
  lokasi: string;
  mesin: string;
  frekuensi: string;
  tgl_dalam_jendela: string;
  tgl_revisi: string;
  status_manual: 'Menunggu Persetujuan' | 'Disetujui' | 'Ditolak';
  alasan: string;
  disetujui_oleh: string;
  tgl_persetujuan: string | null;
  diajukan_oleh: string;
  diajukan_pada: string;
}

export interface ToolLoanRecord {
  id: string;
  loan_code: string;
  tool_id: string;
  kode_alat: string;
  nama_alat: string;
  qty: number;
  peminjam_user_id: string | null;
  peminjam_nama: string;
  keperluan: string;
  work_order_id: string | null;
  no_wo: string;
  pinjam_pada: string;
  rencana_kembali: string | null;
  kembali_pada: string | null;
  kondisi_kembali: '' | 'Baik' | 'Perlu Perbaikan' | 'Rusak';
  catatan: string;
  dicatat_oleh: string;
  diterima_oleh: string;
  status: 'Dipinjam' | 'Dikembalikan' | 'Terlambat';
}

export interface AnnouncementRecord {
  id: string;
  announcement_code: string;
  judul: string;
  isi: string;
  level: 'info' | 'waspada' | 'kritis';
  is_pinned: boolean;
  berlaku_sampai: string | null;
  created_by_name: string;
  created_at: string;
}

function pickOne<T>(val: T | T[] | null | undefined): T | null {
  if (!val) return null;
  return Array.isArray(val) ? (val[0] ?? null) : val;
}

// ============================================================================
// 1. WORK ORDER v4 QUERIES & MUTATIONS
// ============================================================================
export function useWorkOrdersV4() {
  return useQuery({
    queryKey: ['work_orders'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('work_orders')
        .select(
          `
          id, wo_number, asset_id, objek_non_mesin, departemen, lokasi_wo, sumber,
          laporan_id, priority, status, problem_description, action_taken, penyebab,
          detail_penyebab, rca, target_selesai, assigned_technician_id, multi_pic,
          menit_kerja, t_segmen, menit_tunggu, t_tunggu, downtime_minutes,
          foto_before_path, foto_before_url, foto_after_path, foto_after_url,
          qc_status, qc_name, user_status, user_name, koor_mtc_status, koor_mtc_name,
          rejected_reason, sparepart_id, sparepart_qty, created_at, approved_at, completed_at, verified_at,
          request_date, request_time, request_shift, request_photos,
          execution_date, execution_team, execution_photos, hygiene_checklist,
          request_signatures, handover_signatures, outstanding_shift, template_snapshot,
          operational_date, shift_code, pic_technician_ids,
          target_shift, target_operational_date, escalation_status, escalation_reason,
          escalation_action, escalated_by, escalated_by_name, escalated_at,
          kpi_penalty_flag, kpi_excused_flag, missed_at,
          master_assets ( asset_code, asset_name, facility, lokasi ),
          technician:users!work_orders_assigned_technician_id_fkey ( full_name ),
          work_order_parts ( id, work_order_id, sparepart_id, part_code, part_name, unit, uom_id, conversion_factor, qty_base, qty, unit_price, created_at )
        `
        )
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .limit(300);
      if (error) throw error;
      return (data || []).map((row) => ({
        ...row,
        multi_pic: normalizePicMembers(row.multi_pic),
        master_assets: pickOne(
          row.master_assets as
            | { asset_code: string; asset_name: string; facility: string; lokasi: string }
            | { asset_code: string; asset_name: string; facility: string; lokasi: string }[]
            | null
        ),
        technician: pickOne(
          row.technician as { full_name: string } | { full_name: string }[] | null
        ),
        work_order_parts: Array.isArray(row.work_order_parts)
          ? (row.work_order_parts as WorkOrderPartItem[])
          : [],
      })) as WorkOrderV4[];
    },
  });
}

export function useWoSignatures(woNumber?: string | null) {
  return useQuery({
    queryKey: ['wo_signatures', woNumber || 'none'],
    enabled: Boolean(woNumber),
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('digital_signatures')
        .select('id, modul, ref_code, ref_uuid, jenis, signer_name, storage_path, signed_at')
        .eq('modul', 'WO')
        .eq('ref_code', woNumber!)
        .order('signed_at', { ascending: true });
      if (error) throw error;
      return (data || []) as DigitalSignatureRow[];
    },
  });
}

export function useCreateWorkOrderV4() {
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
      foto_before_path?: string;
      foto_before_url?: string;
      ttd_pemohon_path?: string;
      assigned_technician_id?: string | null;
      multi_pic?: PicMember[];
    }) => {
      return withUploadGuard(async () => {
        const { data, error } = await supabase.rpc('rpc_create_work_order', {
          p_asset_id: params.asset_id || null,
          p_objek_non_mesin: params.objek_non_mesin || '',
          p_departemen: params.departemen || 'Produksi',
          p_lokasi_wo: params.lokasi_wo || '',
          p_priority: params.priority,
          p_problem_description: params.problem_description,
          p_target_selesai: params.target_selesai || null,
          p_sumber: params.sumber || 'Manual',
          p_foto_before_path: params.foto_before_path || '',
          p_foto_before_url: params.foto_before_url || '',
          p_ttd_pemohon_path: params.ttd_pemohon_path || '',
          p_assigned_technician_id: params.assigned_technician_id || null,
          p_multi_pic: params.multi_pic || [],
        });
        if (error) throw error;
        return data as { id: string; wo_number: string; status: WoStatus };
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['work_orders'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useAssignIssueToWo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      report_id: string;
      assigned_technician_id: string;
      multi_pic: PicMember[];
      priority?: WoPriority;
      ttd_admin_path?: string;
    }) => {
      return withUploadGuard(async () => {
        const { data, error } = await supabase.rpc('rpc_assign_issue_to_wo', {
          p_report_id: params.report_id,
          p_assigned_technician_id: params.assigned_technician_id,
          p_multi_pic: params.multi_pic,
          p_priority: params.priority || 'High',
          p_ttd_admin_path: params.ttd_admin_path || '',
        });
        if (error) throw error;
        return data as { work_order_id: string; wo_number: string; no_log: number };
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['machine_issue_reports'] });
      qc.invalidateQueries({ queryKey: ['work_orders'] });
      qc.invalidateQueries({ queryKey: ['activity_logs'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useApproveOrRejectWo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      wo_id: string;
      action: 'approve' | 'reject';
      assigned_technician_id?: string | null;
      multi_pic?: PicMember[];
      ttd_admin_path?: string;
      rejected_reason?: string;
    }) => {
      return withUploadGuard(async () => {
        const { data, error } = await supabase.rpc('rpc_approve_or_reject_wo', {
          p_wo_id: params.wo_id,
          p_action: params.action,
          p_assigned_technician_id: params.assigned_technician_id || null,
          p_multi_pic: params.multi_pic || [],
          p_ttd_admin_path: params.ttd_admin_path || '',
          p_rejected_reason: params.rejected_reason || '',
        });
        if (error) throw error;
        return data as { wo_number: string; status: WoStatus };
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['work_orders'] });
      qc.invalidateQueries({ queryKey: ['wo_signatures'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useToggleWoTimer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: { wo_id: string; target_status: 'In Progress' | 'Waiting Part' }) => {
      const { data, error } = await supabase.rpc('rpc_toggle_wo_timer', {
        p_wo_id: params.wo_id,
        p_target_status: params.target_status,
      });
      if (error) throw error;
      return data as {
        wo_number: string;
        status: WoStatus;
        menit_kerja: number;
        menit_tunggu: number;
      };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['work_orders'] });
    },
  });
}

export function useCompleteWo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      wo_id: string;
      action_taken: string;
      penyebab?: string;
      detail_penyebab?: string;
      rca?: string;
      downtime_override?: number | null;
      foto_before_path?: string;
      foto_before_url?: string;
      foto_after_path?: string;
      foto_after_url?: string;
      parts: Array<{ sparepart_id: string; qty: number; satuan?: string; uom_id?: string | null }>;
      signatures: Array<{ jenis: string; signer_name: string; storage_path: string }>;
      qc_status: 'Pending' | 'Signed' | 'N/A';
      qc_name?: string;
      user_status: 'Pending' | 'Signed' | 'N/A';
      user_name?: string;
    }) => {
      return withUploadGuard(async () => {
        const { data, error } = await supabase.rpc('rpc_complete_wo', {
          p_wo_id: params.wo_id,
          p_action_taken: params.action_taken,
          p_penyebab: params.penyebab || '',
          p_detail_penyebab: params.detail_penyebab || '',
          p_rca: params.rca || '',
          p_downtime_override: params.downtime_override ?? null,
          p_foto_before_path: params.foto_before_path || '',
          p_foto_before_url: params.foto_before_url || '',
          p_foto_after_path: params.foto_after_path || '',
          p_foto_after_url: params.foto_after_url || '',
          p_parts: params.parts,
          p_signatures: params.signatures,
          p_qc_status: params.qc_status,
          p_qc_name: params.qc_name || '',
          p_user_status: params.user_status,
          p_user_name: params.user_name || '',
        });
        if (error) throw error;
        return data as {
          wo_number: string;
          status: WoStatus;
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

export function useUpdateWoTargetShift() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      wo_id: string;
      target_shift: number;
      target_date?: string | null;
      catatan?: string;
    }) => {
      const { data, error } = await supabase.rpc('rpc_update_wo_target_shift', {
        p_wo_id: params.wo_id,
        p_target_shift: params.target_shift,
        p_target_date: params.target_date || null,
        p_catatan: params.catatan || '',
      });
      if (error) throw error;
      return data as { wo_id: string; wo_number: string; target_shift: number };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['work_orders'] });
      qc.invalidateQueries({ queryKey: ['technician_kpi_events'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useClosingWo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: { wo_id: string; ttd_spv_path: string }) => {
      return withUploadGuard(async () => {
        const { data, error } = await supabase.rpc('rpc_closing_wo', {
          p_wo_id: params.wo_id,
          p_ttd_spv_path: params.ttd_spv_path,
        });
        if (error) throw error;
        return data as { wo_number: string; status: WoStatus };
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['work_orders'] });
      qc.invalidateQueries({ queryKey: ['machine_issue_reports'] });
      qc.invalidateQueries({ queryKey: ['wo_signatures'] });
      qc.invalidateQueries({ queryKey: ['technician_kpi_events'] });
    },
  });
}

// ============================================================================
// 2. ACTIVITY LOGBOOK SHIFT & SERAH TERIMA SHIFT
// ============================================================================
export function useActivityLogs() {
  return useQuery({
    queryKey: ['activity_logs'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('activity_logs')
        .select(
          `
          id, no_log, tahun, tanggal, shift, pic, pic_names, waktu_mulai, waktu_akhir,
          durasi_menit, jenis_pekerjaan, gedung, bagian, lokasi, asset_id, id_mesin,
          nama_mesin, kategori_ampoe, part_problems, problems, why_root_cause, do_action,
          cara_penanganan, penyebab, status, part_used, work_order_id, no_wo,
          foto_path, foto_url, created_by_name, created_at
        `
        )
        .is('deleted_at', null)
        .order('no_log', { ascending: false })
        .limit(400);
      if (error) throw error;
      return (data || []).map((r) => ({
        ...r,
        pic: normalizePicMembers(r.pic),
        part_used: Array.isArray(r.part_used) ? (r.part_used as ActivityUsedPart[]) : [],
      })) as ActivityLogRecord[];
    },
  });
}

export function useCreateActivityWithParts() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      tanggal: string;
      shift: number;
      pic: PicMember[];
      waktu_mulai?: string | null;
      waktu_akhir?: string | null;
      durasi_menit: number;
      jenis_pekerjaan: string;
      gedung: string;
      bagian: string;
      lokasi: string;
      asset_id?: string | null;
      kategori_ampoe: AmpOeCategory;
      part_problems?: string;
      problems: string;
      why_root_cause?: string;
      do_action: string;
      cara_penanganan?: string;
      penyebab?: string;
      status: 'Open' | 'In Progress' | 'Selesai' | 'Pending';
      parts: Array<{ sparepart_id: string; qty: number; satuan?: string; uom_id?: string | null }>;
      work_order_id?: string | null;
      no_wo?: string;
      foto_path?: string;
      foto_url?: string;
    }) => {
      return withUploadGuard(async () => {
        const { data, error } = await supabase.rpc('rpc_create_activity_with_parts', {
          p_tanggal: params.tanggal,
          p_shift: params.shift,
          p_pic: params.pic,
          p_waktu_mulai: params.waktu_mulai || null,
          p_waktu_akhir: params.waktu_akhir || null,
          p_durasi_menit: params.durasi_menit,
          p_jenis_pekerjaan: params.jenis_pekerjaan,
          p_gedung: params.gedung,
          p_bagian: params.bagian,
          p_lokasi: params.lokasi,
          p_asset_id: params.asset_id || null,
          p_kategori_ampoe: params.kategori_ampoe,
          p_part_problems: params.part_problems || '',
          p_problems: params.problems,
          p_why_root_cause: params.why_root_cause || '',
          p_do_action: params.do_action,
          p_cara_penanganan: params.cara_penanganan || '',
          p_penyebab: params.penyebab || '',
          p_status: params.status,
          p_parts: params.parts,
          p_work_order_id: params.work_order_id || null,
          p_no_wo: params.no_wo || '',
          p_foto_path: params.foto_path || '',
          p_foto_url: params.foto_url || '',
        });
        if (error) throw error;
        return data as { id: string; no_log: number };
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['activity_logs'] });
      qc.invalidateQueries({ queryKey: ['spareparts'] });
    },
  });
}

export function useShiftHandovers() {
  return useQuery({
    queryKey: ['shift_handovers'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('shift_handovers')
        .select(
          'id, handover_code, tanggal, shift, nama_shift, dari_nama, dari_username, catatan, hal_penting, ringkasan_json, diterima_oleh, diterima_username, diterima_pada, catatan_terima, status, created_at'
        )
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      return (data || []) as ShiftHandoverRecord[];
    },
  });
}

export function useSaveShiftHandover() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      tanggal: string;
      shift: number;
      nama_shift: string;
      dari_user_id?: string;
      dari_nama: string;
      dari_username: string;
      catatan: string;
      hal_penting: string;
      ringkasan_json: Record<string, unknown>;
    }) => {
      return withUploadGuard(async () => {
        const code = `ST-${String(Date.now()).slice(-6)}`;
        const { error } = await supabase.from('shift_handovers').insert([
          {
            handover_code: code,
            tanggal: payload.tanggal,
            shift: payload.shift,
            nama_shift: payload.nama_shift,
            dari_user_id: payload.dari_user_id || null,
            dari_nama: payload.dari_nama,
            dari_username: payload.dari_username,
            catatan: payload.catatan.trim(),
            hal_penting: payload.hal_penting.trim(),
            ringkasan_json: payload.ringkasan_json,
            status: 'Menunggu Serah Terima',
          },
        ]);
        if (error) throw error;
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['shift_handovers'] });
    },
  });
}

export function useAcknowledgeHandover() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      id: string;
      diterima_user_id?: string;
      diterima_oleh: string;
      diterima_username: string;
      catatan_terima: string;
    }) => {
      const { error } = await supabase
        .from('shift_handovers')
        .update({
          diterima_user_id: payload.diterima_user_id || null,
          diterima_oleh: payload.diterima_oleh,
          diterima_username: payload.diterima_username,
          diterima_pada: new Date().toISOString(),
          catatan_terima: payload.catatan_terima.trim(),
          status: 'Diterima',
          updated_at: new Date().toISOString(),
        })
        .eq('id', payload.id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['shift_handovers'] });
    },
  });
}

// ============================================================================
// 3. PREVENTIVE MAINTENANCE (PM) QUERIES & MUTATIONS
// ============================================================================
export function usePmPlans() {
  return useQuery({
    queryKey: ['pm_plans'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('pm_plans')
        .select(
          'id, plan_code, asset_id, lokasi, mesin, frekuensi, hari_pelaksanaan, mulai_plan, akhir_plan, catatan, wajib_foto, pm_items_enabled, is_active, is_deleted, deleted_at, last_rescheduled_by_name, last_rescheduled_at, last_rescheduled_note, updated_at'
        )
        .eq('is_deleted', false)
        .order('lokasi', { ascending: true })
        .order('mesin', { ascending: true });
      if (error) throw error;
      return (data || []).map((row) => ({
        ...row,
        frekuensi: normalizePmFrequency(row.frekuensi, row.catatan),
        pm_items_enabled: Boolean((row as { pm_items_enabled?: boolean | null }).pm_items_enabled),
        is_deleted: Boolean((row as { is_deleted?: boolean | null }).is_deleted),
        deleted_at: (row as { deleted_at?: string | null }).deleted_at ?? null,
        last_rescheduled_by_name: String(
          (row as { last_rescheduled_by_name?: string | null }).last_rescheduled_by_name || ''
        ),
        last_rescheduled_at:
          (row as { last_rescheduled_at?: string | null }).last_rescheduled_at ?? null,
        last_rescheduled_note: String(
          (row as { last_rescheduled_note?: string | null }).last_rescheduled_note || ''
        ),
      })) as PmPlanRecord[];
    },
  });
}

async function generateNextPmPlanCode(): Promise<string> {
  const { data } = await supabase
    .from('pm_plans')
    .select('plan_code')
    .order('plan_code', { ascending: false })
    .limit(500);
  let maxNum = 0;
  for (const row of data || []) {
    const m = /^PMP-(\d+)$/i.exec(String(row.plan_code || '').trim());
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  const nextNum = maxNum + 1;
  return `PMP-${String(nextNum).padStart(4, '0')}`;
}

export function useSavePmPlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (plan: Partial<PmPlanRecord> & { id?: string }) => {
      if (plan.mulai_plan && plan.akhir_plan && plan.mulai_plan > plan.akhir_plan) {
        throw new Error('Tanggal Mulai Plan tidak boleh lebih besar dari Tanggal Akhir Plan.');
      }

      const normalizedFreq = plan.frekuensi
        ? normalizePmFrequencyLabel(plan.frekuensi)
        : undefined;

      if (plan.id) {
        const {
          id,
          is_deleted: _ignoreDeleted,
          deleted_at: _ignoreDeletedAt,
          ...rawRest
        } = plan;
        void _ignoreDeleted;
        void _ignoreDeletedAt;
        const rest: Partial<PmPlanRecord> = { ...rawRest };
        if (normalizedFreq) {
          rest.frekuensi = normalizedFreq;
          if (rest.catatan !== undefined) {
            rest.catatan = stripLegacyFrequencyTag(rest.catatan);
          } else {
            const { data: existingRow } = await supabase
              .from('pm_plans')
              .select('catatan')
              .eq('id', id)
              .maybeSingle();
            if (existingRow?.catatan && /\[Frek asli:\s*[^\]]+\]/i.test(existingRow.catatan)) {
              rest.catatan = stripLegacyFrequencyTag(existingRow.catatan);
            }
          }
        }
        const { data: updated, error } = await supabase
          .from('pm_plans')
          .update({ ...rest, updated_at: new Date().toISOString() })
          .eq('id', id)
          .eq('is_deleted', false)
          .select()
          .single();
        if (error) throw error;
        return {
          ...(updated as PmPlanRecord),
          frekuensi: normalizePmFrequency(
            (updated as PmPlanRecord).frekuensi,
            (updated as PmPlanRecord).catatan
          ),
          pm_items_enabled: Boolean(
            (updated as { pm_items_enabled?: boolean | null }).pm_items_enabled
          ),
        } as PmPlanRecord;
      }

      const payload: Partial<PmPlanRecord> = {
        ...plan,
        ...(normalizedFreq ? { frekuensi: normalizedFreq } : {}),
        ...(plan.catatan !== undefined ? { catatan: stripLegacyFrequencyTag(plan.catatan) } : {}),
      };

      const explicitCode = payload.plan_code?.trim();
      const firstCode = explicitCode || (await generateNextPmPlanCode());
      const { data: inserted, error } = await supabase
        .from('pm_plans')
        .insert([{ ...payload, plan_code: firstCode }])
        .select()
        .single();

      if (error && !explicitCode && error.code === '23505') {
        const fallbackCode = `PMP-${String(Date.now()).slice(-6)}`;
        const { data: retried, error: retryErr } = await supabase
          .from('pm_plans')
          .insert([{ ...payload, plan_code: fallbackCode }])
          .select()
          .single();
        if (retryErr) throw retryErr;
        return retried as PmPlanRecord;
      }
      if (error) throw error;
      return {
        ...(inserted as PmPlanRecord),
        frekuensi: normalizePmFrequency(
          (inserted as PmPlanRecord).frekuensi,
          (inserted as PmPlanRecord).catatan
        ),
        pm_items_enabled: Boolean(
          (inserted as { pm_items_enabled?: boolean | null }).pm_items_enabled
        ),
      } as PmPlanRecord;
    },
    onSuccess: (savedRecord) => {
      if (savedRecord?.id) {
        const normalizedSaved: PmPlanRecord = {
          ...savedRecord,
          frekuensi: normalizePmFrequency(savedRecord.frekuensi, savedRecord.catatan),
          pm_items_enabled: Boolean(savedRecord.pm_items_enabled),
        };
        qc.setQueryData<PmPlanRecord[]>(['pm_plans'], (prev) => {
          if (!Array.isArray(prev)) return [normalizedSaved];
          const exists = prev.some((p) => p.id === normalizedSaved.id);
          if (exists) {
            return prev.map((p) => (p.id === normalizedSaved.id ? normalizedSaved : p));
          }
          return [...prev, normalizedSaved];
        });
      }
      qc.invalidateQueries({ queryKey: ['pm_plans'] });
      qc.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

export interface SoftDeletePmPlanResult {
  deleted: boolean;
  already_deleted?: boolean;
  plan_id: string;
  plan_code: string;
  mesin: string;
  frekuensi: string;
  preserved_history_count: number;
}

/**
 * Menghapus Program Plan PM secara aman via Soft Delete (`rpc_soft_delete_pm_plan`):
 * - Menandai `is_deleted = true, is_active = false, deleted_at = now()` pada `pm_plans`.
 * - TIDAK PERNAH menghapus atau merusak referensi `plan_id` di `pm_histories`.
 */
export function useDeletePmPlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (planId: string): Promise<SoftDeletePmPlanResult> => {
      const { data, error } = await supabase.rpc('rpc_soft_delete_pm_plan', {
        p_plan_id: planId,
      });
      if (error) throw error;
      return (data as SoftDeletePmPlanResult) || {
        deleted: true,
        plan_id: planId,
        plan_code: '',
        mesin: '',
        frekuensi: '',
        preserved_history_count: 0,
      };
    },
    onSuccess: (result) => {
      const deletedId = result?.plan_id;
      if (deletedId) {
        qc.setQueryData<PmPlanRecord[]>(['pm_plans'], (prev) =>
          Array.isArray(prev) ? prev.filter((p) => p.id !== deletedId) : prev
        );
      }
      qc.invalidateQueries({ queryKey: ['pm_plans'] });
      qc.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

export function useReorderPmAssets() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (items: Array<{ id: string; sort_order: number }>) => {
      const { data, error } = await supabase.rpc('rpc_reorder_pm_assets', {
        p_items: items,
      });
      if (error) throw error;
      return data as { updated_count: number };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['master_assets_full'] });
      qc.invalidateQueries({ queryKey: ['assets'] });
      qc.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

export async function fetchPmHistoriesByYear(year: number): Promise<PmHistoryRecord[]> {
  const startIso = `${year - 1}-12-01`;
  const endIso = `${year + 1}-01-31`;
  const { data, error } = await supabase
    .from('pm_histories')
    .select(
      'id, history_code, plan_id, plan_code, asset_id, lokasi, mesin, tanggal, jam_pelaksanaan, shift, teknisi_1, teknisi_2, teknisi_3, pelaksana_names, frekuensi, masuk_periode, catatan, hasil, detail_cek, foto_path, foto_url, work_order_id, no_wo, status, operational_date, shift_code, pic_technician_ids, is_quick_mode, created_by_name, created_at, edited_by, edited_by_name, edited_at, edit_reason'
    )
    .gte('tanggal', startIso)
    .lte('tanggal', endIso)
    .order('tanggal', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(2500);
  if (error) throw error;
  return (data || []).map((r) => ({
    ...r,
    plan_code: String((r as { plan_code?: string | null }).plan_code || ''),
    jam_pelaksanaan: String((r as { jam_pelaksanaan?: string | null }).jam_pelaksanaan || ''),
    pelaksana_names: Array.isArray((r as { pelaksana_names?: unknown }).pelaksana_names)
      ? (r as { pelaksana_names: string[] }).pelaksana_names
      : [],
    is_quick_mode: Boolean((r as { is_quick_mode?: boolean | null }).is_quick_mode),
    detail_cek: Array.isArray(r.detail_cek) ? (r.detail_cek as PmChecklistAnswer[]) : [],
    edited_by: (r as { edited_by?: string | null }).edited_by ?? null,
    edited_by_name: String((r as { edited_by_name?: string | null }).edited_by_name || ''),
    edited_at: (r as { edited_at?: string | null }).edited_at ?? null,
    edit_reason: String((r as { edit_reason?: string | null }).edit_reason || ''),
  })) as PmHistoryRecord[];
}

export function usePmHistoriesByYear(year: number) {
  return useQuery({
    queryKey: ['pm_histories', 'year', year],
    staleTime: DEFAULT_STALE_TIME,
    placeholderData: (prev) => prev,
    queryFn: () => fetchPmHistoriesByYear(year),
  });
}

export function usePmHistories() {
  return useQuery({
    queryKey: ['pm_histories'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('pm_histories')
        .select(
          'id, history_code, plan_id, plan_code, asset_id, lokasi, mesin, tanggal, jam_pelaksanaan, shift, teknisi_1, teknisi_2, teknisi_3, pelaksana_names, frekuensi, masuk_periode, catatan, hasil, detail_cek, foto_path, foto_url, work_order_id, no_wo, status, operational_date, shift_code, pic_technician_ids, is_quick_mode, created_by_name, created_at, edited_by, edited_by_name, edited_at, edit_reason'
        )
        .order('tanggal', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(800);
      if (error) throw error;
      return (data || []).map((r) => ({
        ...r,
        plan_code: String((r as { plan_code?: string | null }).plan_code || ''),
        jam_pelaksanaan: String((r as { jam_pelaksanaan?: string | null }).jam_pelaksanaan || ''),
        pelaksana_names: Array.isArray((r as { pelaksana_names?: unknown }).pelaksana_names)
          ? ((r as { pelaksana_names: string[] }).pelaksana_names)
          : [],
        is_quick_mode: Boolean((r as { is_quick_mode?: boolean | null }).is_quick_mode),
        detail_cek: Array.isArray(r.detail_cek) ? (r.detail_cek as PmChecklistAnswer[]) : [],
        edited_by: (r as { edited_by?: string | null }).edited_by ?? null,
        edited_by_name: String((r as { edited_by_name?: string | null }).edited_by_name || ''),
        edited_at: (r as { edited_at?: string | null }).edited_at ?? null,
        edit_reason: String((r as { edit_reason?: string | null }).edit_reason || ''),
      })) as PmHistoryRecord[];
    },
  });
}

export function usePmChecklistTemplates() {
  return useQuery({
    queryKey: ['pm_checklist_templates'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('pm_checklist_templates')
        .select(
          'id, kode, mesin_kunci, asset_id, frekuensi, urutan, pertanyaan, parameter_standar, tipe, satuan, wajib_foto, is_active'
        )
        .order('mesin_kunci', { ascending: true })
        .order('frekuensi', { ascending: true })
        .order('urutan', { ascending: true });
      if (error) throw error;
      return (data || []).map((row) => ({
        ...row,
        frekuensi: normalizePmFrequencyLabel(row.frekuensi),
        parameter_standar: row.parameter_standar || 'Kondisi baik & berfungsi normal',
        wajib_foto: row.wajib_foto !== false,
      })) as PmChecklistTemplate[];
    },
  });
}

export function useSavePmChecklistTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (tpl: Partial<PmChecklistTemplate> & { id?: string }) => {
      const { data, error } = await supabase.rpc('rpc_save_pm_checklist_template', {
        p_payload: tpl,
      });
      if (error) throw error;
      return data as PmChecklistTemplate;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pm_checklist_templates'] });
      qc.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

export function useDeletePmChecklistTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await supabase.rpc('rpc_delete_pm_checklist_template', {
        p_id: id,
      });
      if (error) throw error;
      return data as { deleted_id: string; kode: string };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pm_checklist_templates'] });
      qc.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

export function useReorderPmChecklistTemplates() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (items: Array<{ id: string; urutan: number }>) => {
      const { data, error } = await supabase.rpc('rpc_reorder_pm_checklist_templates', {
        p_items: items,
      });
      if (error) throw error;
      return data as { updated_count: number };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pm_checklist_templates'] });
      qc.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

export function useSetPmPhotoPolicy() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      scope: 'asset' | 'schedule' | 'all_items';
      wajib_foto: boolean;
      asset_id?: string | null;
      plan_id?: string | null;
      mesin_kunci?: string | null;
      frekuensi?: string | null;
    }) => {
      const { data, error } = await supabase.rpc('rpc_set_pm_photo_policy', {
        p_scope: params.scope,
        p_wajib_foto: params.wajib_foto,
        p_asset_id: params.asset_id || null,
        p_plan_id: params.plan_id || null,
        p_mesin_kunci: params.mesin_kunci || null,
        p_frekuensi: params.frekuensi || null,
      });
      if (error) throw error;
      return data as { scope: string; wajib_foto: boolean; updated_count: number };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['master_assets_full'] });
      qc.invalidateQueries({ queryKey: ['pm_plans'] });
      qc.invalidateQueries({ queryKey: ['pm_checklist_templates'] });
      qc.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

export function useTogglePmItemsEnabled() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      enabled: boolean;
      assetId?: string | null;
      planId?: string | null;
      lokasi?: string | null;
      mesin?: string | null;
      scope?: 'single' | 'all';
    }) => {
      const { data, error } = await supabase.rpc('rpc_set_pm_items_enabled', {
        p_enabled: params.enabled,
        p_asset_id: params.assetId || null,
        p_plan_id: params.planId || null,
        p_scope: params.scope || 'single',
      });
      if (error) throw error;
      return data as {
        scope: 'single' | 'all';
        asset_id?: string | null;
        plan_id?: string | null;
        pm_items_enabled: boolean;
        updated_assets: number;
        updated_plans: number;
      };
    },
    onMutate: async (vars) => {
      await Promise.all([
        qc.cancelQueries({ queryKey: ['master_assets_full'] }),
        qc.cancelQueries({ queryKey: ['pm_plans'] }),
      ]);

      const prevAssets = qc.getQueryData<Array<Record<string, unknown>>>(['master_assets_full']);
      const prevPlans = qc.getQueryData<PmPlanRecord[]>(['pm_plans']);
      const scope = vars.scope || 'single';
      const normLok = String(vars.lokasi || '').trim().toLowerCase();
      const normMesin = String(vars.mesin || '').trim().toLowerCase();

      if (scope === 'all') {
        if (prevAssets) {
          qc.setQueryData(
            ['master_assets_full'],
            prevAssets.map((a) =>
              a.status === 'Disposed' ? a : { ...a, pm_items_enabled: vars.enabled }
            )
          );
        }
        if (prevPlans) {
          qc.setQueryData(
            ['pm_plans'],
            prevPlans.map((p) => (p.is_active ? { ...p, pm_items_enabled: vars.enabled } : p))
          );
        }
      } else {
        let matchedAssetId = vars.assetId || null;
        if (!matchedAssetId && vars.planId && prevPlans) {
          const foundPlan = prevPlans.find((p) => p.id === vars.planId);
          if (foundPlan?.asset_id) matchedAssetId = foundPlan.asset_id;
        }
        if (!matchedAssetId && prevAssets && normLok && normMesin) {
          const foundAsset = prevAssets.find(
            (a) =>
              String(a.lokasi || '').trim().toLowerCase() === normLok &&
              String(a.asset_name || '').trim().toLowerCase() === normMesin
          );
          if (foundAsset && typeof foundAsset.id === 'string') {
            matchedAssetId = foundAsset.id;
          }
        }

        let targetLok = normLok;
        let targetMesin = normMesin;
        if (matchedAssetId && prevAssets) {
          const matched = prevAssets.find((a) => a.id === matchedAssetId);
          if (matched) {
            targetLok = String(matched.lokasi || '').trim().toLowerCase();
            targetMesin = String(matched.asset_name || '').trim().toLowerCase();
          }
        }

        if (prevAssets && matchedAssetId) {
          qc.setQueryData(
            ['master_assets_full'],
            prevAssets.map((a) =>
              a.id === matchedAssetId ? { ...a, pm_items_enabled: vars.enabled } : a
            )
          );
        }
        if (prevPlans) {
          qc.setQueryData(
            ['pm_plans'],
            prevPlans.map((p) => {
              const matchesPlan =
                (vars.planId && p.id === vars.planId) ||
                (matchedAssetId && p.asset_id === matchedAssetId) ||
                (targetLok &&
                  targetMesin &&
                  p.lokasi.trim().toLowerCase() === targetLok &&
                  p.mesin.trim().toLowerCase() === targetMesin);
              return matchesPlan ? { ...p, pm_items_enabled: vars.enabled } : p;
            })
          );
        }
      }

      return { prevAssets, prevPlans };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prevAssets) qc.setQueryData(['master_assets_full'], ctx.prevAssets);
      if (ctx?.prevPlans) qc.setQueryData(['pm_plans'], ctx.prevPlans);
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['master_assets_full'] });
      qc.invalidateQueries({ queryKey: ['pm_plans'] });
      qc.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

export function useCopyPmChecklistTemplates() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      source_asset_id?: string | null;
      source_mesin_kunci?: string;
      source_frekuensi: string;
      target_asset_id?: string | null;
      target_mesin_kunci?: string;
      target_frekuensi: string;
    }) => {
      const { data, error } = await supabase.rpc('rpc_copy_pm_checklist_templates', {
        p_source_asset_id: params.source_asset_id || null,
        p_source_mesin_kunci: params.source_mesin_kunci || '',
        p_source_frekuensi: params.source_frekuensi,
        p_target_asset_id: params.target_asset_id || null,
        p_target_mesin_kunci: params.target_mesin_kunci || '',
        p_target_frekuensi: params.target_frekuensi,
      });
      if (error) throw error;
      return data as { copied_count: number };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pm_checklist_templates'] });
      qc.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

export interface BatchCopyPmChecklistParams {
  source_asset_id?: string | null;
  source_mesin_kunci?: string;
  source_frekuensi?: string; // 'ALL' atau nama frekuensi spesifik
  source_item_ids?: string[];
  target_frekuensi?: string; // 'SAME' atau nama frekuensi spesifik
  mode: 'merge' | 'replace';
  enable_pm_items_on_targets: boolean;
  targets: Array<{
    asset_id?: string | null;
    mesin_kunci?: string;
    plan_id?: string | null;
  }>;
}

export interface BatchCopyPmChecklistResult {
  mode: 'merge' | 'replace';
  source_items_count: number;
  target_machines_count: number;
  total_inserted_items: number;
  replaced_deleted_items: number;
  enabled_targets_count: number;
}

export function useBatchCopyPmChecklistTemplates() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: BatchCopyPmChecklistParams) => {
      const { data, error } = await supabase.rpc('rpc_copy_pm_checklist_items_batch', {
        p_payload: params,
      });
      if (error) throw error;
      return data as BatchCopyPmChecklistResult;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pm_checklist_templates'] });
      qc.invalidateQueries({ queryKey: ['master_assets_full'] });
      qc.invalidateQueries({ queryKey: ['pm_plans'] });
      qc.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

export function useSubmitPmExecution() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      plan_id?: string | null;
      asset_id?: string | null;
      lokasi: string;
      mesin: string;
      tanggal: string;
      jam_pelaksanaan?: string;
      shift: number;
      teknisi_1: string;
      teknisi_2?: string;
      teknisi_3?: string;
      pelaksana_names?: string[];
      frekuensi: string;
      masuk_periode?: string;
      catatan?: string;
      detail_cek: PmChecklistAnswer[];
      foto_path?: string;
      foto_url?: string;
      auto_create_wo_on_ng: boolean;
      is_quick_mode?: boolean;
    }) => {
      return withUploadGuard(async () => {
        const { data, error } = await supabase.rpc('rpc_submit_pm_execution', {
          p_plan_id: params.plan_id || null,
          p_asset_id: params.asset_id || null,
          p_lokasi: params.lokasi,
          p_mesin: params.mesin,
          p_tanggal: params.tanggal,
          p_shift: params.shift,
          p_teknisi_1: params.teknisi_1,
          p_teknisi_2: params.teknisi_2 || '',
          p_teknisi_3: params.teknisi_3 || '',
          p_frekuensi: params.frekuensi,
          p_masuk_periode: params.masuk_periode || '',
          p_catatan: params.catatan || '',
          p_detail_cek: params.detail_cek,
          p_foto_path: params.foto_path || '',
          p_foto_url: params.foto_url || '',
          p_auto_create_wo_on_ng: params.auto_create_wo_on_ng,
          p_is_quick_mode: params.is_quick_mode ?? null,
          p_jam_pelaksanaan: params.jam_pelaksanaan || '',
          p_pelaksana_names:
            params.pelaksana_names && params.pelaksana_names.length > 0
              ? params.pelaksana_names
              : null,
        });
        if (error) throw error;
        return data as {
          id: string;
          history_code: string;
          hasil: string;
          temuan_count?: number;
          is_quick_mode?: boolean;
          jam_pelaksanaan?: string;
          pelaksana_names?: string[];
          work_order_id: string | null;
          no_wo: string;
          created_at?: string;
        };
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pm_histories'] });
      qc.invalidateQueries({ queryKey: ['work_orders'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

async function cleanupPmStoragePhotos(rawPaths: readonly string[]): Promise<void> {
  const safePaths = Array.from(
    new Set(
      rawPaths
        .map((p) => String(p || '').trim())
        .filter(
          (p) =>
            p.length > 0 &&
            !p.includes('..') &&
            (p.startsWith('pm-checklist/') || p.startsWith('pm/'))
        )
    )
  );
  if (safePaths.length === 0) return;
  try {
    const { error } = await supabase.storage.from('cmms-attachments').remove(safePaths);
    if (error) {
      console.warn('[PM Storage Cleanup] Sebagian foto gagal dihapus dari storage:', error.message);
    }
  } catch (err) {
    console.warn('[PM Storage Cleanup] Exception saat membersihkan foto storage:', err);
  }
}

export interface AdminUpdatePmHistoryParams {
  history_id: string;
  tanggal: string;
  jam_pelaksanaan?: string;
  shift: number;
  pelaksana_names: string[];
  frekuensi?: string;
  is_quick_mode: boolean;
  detail_cek: PmChecklistAnswer[];
  catatan?: string;
  edit_reason?: string;
}

export function useAdminUpdatePmHistory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: AdminUpdatePmHistoryParams) => {
      return withUploadGuard(async () => {
        const { data, error } = await supabase.rpc('rpc_admin_update_pm_history', {
          p_history_id: params.history_id,
          p_tanggal: params.tanggal,
          p_jam_pelaksanaan: params.jam_pelaksanaan || '',
          p_shift: params.shift,
          p_pelaksana_names: params.pelaksana_names,
          p_frekuensi: params.frekuensi || null,
          p_is_quick_mode: params.is_quick_mode,
          p_detail_cek: params.is_quick_mode ? [] : params.detail_cek,
          p_catatan: params.catatan || '',
          p_edit_reason: params.edit_reason || '',
        });
        if (error) throw error;

        const res = data as {
          record: Record<string, unknown>;
          removed_photo_paths?: string[];
        };

        if (Array.isArray(res?.removed_photo_paths) && res.removed_photo_paths.length > 0) {
          void cleanupPmStoragePhotos(res.removed_photo_paths);
        }

        const r = res.record;
        const normalized: PmHistoryRecord = {
          ...(r as unknown as PmHistoryRecord),
          jam_pelaksanaan: String(r.jam_pelaksanaan || ''),
          pelaksana_names: Array.isArray(r.pelaksana_names) ? (r.pelaksana_names as string[]) : [],
          is_quick_mode: Boolean(r.is_quick_mode),
          detail_cek: Array.isArray(r.detail_cek) ? (r.detail_cek as PmChecklistAnswer[]) : [],
          edited_by: (r.edited_by as string | null) ?? null,
          edited_by_name: String(r.edited_by_name || ''),
          edited_at: (r.edited_at as string | null) ?? null,
          edit_reason: String(r.edit_reason || ''),
        };

        return {
          record: normalized,
          removedPhotoPaths: Array.isArray(res?.removed_photo_paths)
            ? res.removed_photo_paths
            : [],
        };
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pm_histories'] });
      qc.invalidateQueries({ queryKey: ['lbi_item_card_history'] });
      qc.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

export function useAdminDeletePmHistory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: { history_id: string; reason?: string }) => {
      const { data, error } = await supabase.rpc('rpc_admin_delete_pm_history', {
        p_history_id: params.history_id,
        p_reason: params.reason || '',
      });
      if (error) throw error;

      const res = data as {
        deleted_id: string;
        history_code: string;
        mesin: string;
        lokasi: string;
        tanggal: string;
        photo_paths?: string[];
      };

      if (Array.isArray(res?.photo_paths) && res.photo_paths.length > 0) {
        await cleanupPmStoragePhotos(res.photo_paths);
      }

      return res;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pm_histories'] });
      qc.invalidateQueries({ queryKey: ['lbi_item_card_history'] });
      qc.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

export function useShiftActiveSessionPicIds(
  operationalDate: string | null | undefined,
  shiftCode: 'SHIFT_1' | 'SHIFT_2' | 'SHIFT_3' | null | undefined
) {
  return useQuery({
    queryKey: ['shift_active_sessions', 'pics', operationalDate || '', shiftCode || ''],
    enabled: Boolean(operationalDate && shiftCode),
    staleTime: 30_000,
    queryFn: async () => {
      if (!operationalDate || !shiftCode) return [] as string[];
      const { data, error } = await supabase
        .from('shift_active_sessions')
        .select('technician_ids')
        .eq('operational_date', operationalDate)
        .eq('shift_code', shiftCode)
        .maybeSingle();
      if (error || !data || !Array.isArray(data.technician_ids)) {
        return [] as string[];
      }
      return data.technician_ids as string[];
    },
  });
}

export function usePmScheduleRevisions() {
  return useQuery({
    queryKey: ['pm_schedule_revisions'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('pm_schedule_revisions')
        .select(
          'id, revision_code, plan_id, asset_id, lokasi, mesin, frekuensi, tgl_dalam_jendela, tgl_revisi, status_manual, alasan, disetujui_oleh, tgl_persetujuan, diajukan_oleh, diajukan_pada'
        )
        .order('tgl_persetujuan', { ascending: false, nullsFirst: false })
        .order('diajukan_pada', { ascending: false })
        .limit(1000);
      if (error) throw error;
      return (data || []) as PmScheduleRevision[];
    },
  });
}

export type PmCellDragAction = 'plan_single' | 'plan_series' | 'done_only' | 'both_pd';

export interface SuperAdminReschedulePmCellPayload {
  action: PmCellDragAction;
  plan_scope?: 'single' | 'series';
  asset_id: string;
  asset_name?: string;
  lokasi?: string;
  source_date: string;
  target_date: string;
  plan_id?: string | null;
  frekuensi?: string;
  window_start?: string;
  window_end?: string;
  auto_date?: string;
  new_hari_pelaksanaan?: string;
  new_mulai_plan?: string | null;
  has_new_mulai_plan?: boolean;
  history_ids?: string[];
  actor_name_preview?: string;
  active_year?: number;
}

export interface SuperAdminRescheduleUndoSnapshot {
  plan: Record<string, unknown> | null;
  revisions: Array<Record<string, unknown>>;
  histories: Array<Record<string, unknown>>;
}

export interface SuperAdminReschedulePmCellResult {
  ok: boolean;
  action: PmCellDragAction;
  plan_scope: 'single' | 'series';
  actor_name: string;
  audit_note: string;
  updated_plan: PmPlanRecord | null;
  updated_revision: PmScheduleRevision | null;
  updated_histories: PmHistoryRecord[];
  undo_snapshot: SuperAdminRescheduleUndoSnapshot;
}

/**
 * Geser tanggal P / D / PD / ! pada Jadwal Bulanan PM (KHUSUS SUPER ADMIN)
 * dengan Optimistic UI Update instan (0ms), rollback otomatis jika gagal,
 * dan snapshot Undo atomik.
 */
export function useSuperAdminReschedulePmCell() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (
      payload: SuperAdminReschedulePmCellPayload
    ): Promise<SuperAdminReschedulePmCellResult> => {
      const rpcBody: Record<string, unknown> = {
        action: payload.action,
        plan_scope: payload.plan_scope || 'single',
        asset_id: payload.asset_id,
        source_date: payload.source_date,
        target_date: payload.target_date,
        plan_id: payload.plan_id || null,
        frekuensi: payload.frekuensi || 'Bulanan',
        window_start: payload.window_start || payload.source_date,
        window_end: payload.window_end || payload.source_date,
        auto_date: payload.auto_date || payload.source_date,
        new_hari_pelaksanaan: payload.new_hari_pelaksanaan || '',
        history_ids: payload.history_ids || [],
      };
      if (payload.has_new_mulai_plan) {
        rpcBody.new_mulai_plan = payload.new_mulai_plan ?? null;
      }

      const { data, error } = await supabase.rpc('rpc_super_admin_reschedule_pm_cell', {
        p_payload: rpcBody,
      });
      if (error) throw error;
      return data as SuperAdminReschedulePmCellResult;
    },
    onMutate: async (payload) => {
      await Promise.all([
        qc.cancelQueries({ queryKey: ['pm_plans'] }),
        qc.cancelQueries({ queryKey: ['pm_schedule_revisions'] }),
        qc.cancelQueries({ queryKey: ['pm_histories'] }),
      ]);

      const prevPlans = qc.getQueryData<PmPlanRecord[]>(['pm_plans']);
      const prevRevs = qc.getQueryData<PmScheduleRevision[]>(['pm_schedule_revisions']);
      const prevHistEntries = qc.getQueriesData<PmHistoryRecord[]>({
        queryKey: ['pm_histories'],
      });

      const nowIso = new Date().toISOString();
      const actor = payload.actor_name_preview || 'Super Admin';
      const auditPreview = `Digeser oleh ${actor}: ${payload.source_date} -> ${payload.target_date}`;
      const planScope = payload.plan_scope || 'single';
      const movePlanSingle =
        payload.action === 'plan_single' ||
        (payload.action === 'both_pd' && planScope === 'single');
      const movePlanSeries =
        payload.action === 'plan_series' ||
        (payload.action === 'both_pd' && planScope === 'series');
      const moveHistory = payload.action === 'done_only' || payload.action === 'both_pd';

      // Optimistic 1: Single-date revision
      if (movePlanSingle && payload.plan_id) {
        const winStart = payload.window_start || payload.source_date;
        const winEnd = payload.window_end || payload.source_date;
        const anchorDate =
          payload.auto_date &&
          payload.auto_date >= winStart &&
          payload.auto_date <= winEnd
            ? payload.auto_date
            : winStart;
        const normFreq = normalizePmFrequency(payload.frekuensi);

        qc.setQueryData<PmScheduleRevision[]>(['pm_schedule_revisions'], (curr) => {
          const list = Array.isArray(curr) ? [...curr] : [];
          const idx = list.findIndex(
            (r) =>
              r.status_manual === 'Disetujui' &&
              (r.plan_id === payload.plan_id || r.asset_id === payload.asset_id) &&
              normalizePmFrequency(r.frekuensi) === normFreq &&
              r.tgl_dalam_jendela >= winStart &&
              r.tgl_dalam_jendela <= winEnd
          );
          if (idx >= 0) {
            list[idx] = {
              ...list[idx],
              tgl_revisi: payload.target_date,
              alasan: auditPreview,
              disetujui_oleh: actor,
              tgl_persetujuan: nowIso,
            };
            return list;
          }
          const optimisticRev: PmScheduleRevision = {
            id: `opt-rev-${Date.now()}`,
            revision_code: 'REV-TMP',
            plan_id: payload.plan_id ?? null,
            asset_id: payload.asset_id,
            lokasi: payload.lokasi || '',
            mesin: payload.asset_name || '',
            frekuensi: normFreq,
            tgl_dalam_jendela: anchorDate,
            tgl_revisi: payload.target_date,
            status_manual: 'Disetujui',
            alasan: auditPreview,
            disetujui_oleh: actor,
            tgl_persetujuan: nowIso,
            diajukan_oleh: actor,
            diajukan_pada: nowIso,
          };
          return [optimisticRev, ...list];
        });
      }

      // Optimistic 2: Series rule update on pm_plans (+ supersede active window revision)
      if (movePlanSeries && payload.plan_id && payload.new_hari_pelaksanaan) {
        qc.setQueryData<PmPlanRecord[]>(['pm_plans'], (curr) => {
          if (!Array.isArray(curr)) return curr;
          return curr.map((p) =>
            p.id === payload.plan_id
              ? {
                  ...p,
                  hari_pelaksanaan: payload.new_hari_pelaksanaan!,
                  ...(payload.has_new_mulai_plan
                    ? { mulai_plan: payload.new_mulai_plan ?? null }
                    : {}),
                  last_rescheduled_by_name: actor,
                  last_rescheduled_at: nowIso,
                  last_rescheduled_note: `${auditPreview} (Seri: ${payload.new_hari_pelaksanaan})`,
                  updated_at: nowIso,
                }
              : p
          );
        });

        if (payload.window_start && payload.window_end) {
          const normFreq = normalizePmFrequency(payload.frekuensi);
          qc.setQueryData<PmScheduleRevision[]>(['pm_schedule_revisions'], (curr) => {
            if (!Array.isArray(curr)) return curr;
            return curr.map((r) =>
              r.status_manual === 'Disetujui' &&
              (r.plan_id === payload.plan_id || r.asset_id === payload.asset_id) &&
              normalizePmFrequency(r.frekuensi) === normFreq &&
              r.tgl_dalam_jendela >= payload.window_start! &&
              r.tgl_dalam_jendela <= payload.window_end!
                ? { ...r, status_manual: 'Ditolak' as const }
                : r
            );
          });
        }
      }

      // Optimistic 3: History PM date update
      if (moveHistory && payload.history_ids && payload.history_ids.length > 0) {
        const idSet = new Set(payload.history_ids);
        for (const [qKey] of prevHistEntries) {
          qc.setQueryData<PmHistoryRecord[]>(qKey, (curr) => {
            if (!Array.isArray(curr)) return curr;
            return curr.map((h) =>
              idSet.has(h.id)
                ? {
                    ...h,
                    tanggal: payload.target_date,
                    masuk_periode: payload.target_date,
                    edited_by_name: actor,
                    edited_at: nowIso,
                    edit_reason: auditPreview,
                  }
                : h
            );
          });
        }
      }

      return { prevPlans, prevRevs, prevHistEntries };
    },
    onError: (_err, _payload, ctx) => {
      if (!ctx) return;
      if (ctx.prevPlans) qc.setQueryData(['pm_plans'], ctx.prevPlans);
      if (ctx.prevRevs) qc.setQueryData(['pm_schedule_revisions'], ctx.prevRevs);
      for (const [qKey, qData] of ctx.prevHistEntries) {
        qc.setQueryData(qKey, qData);
      }
    },
    onSuccess: (res) => {
      if (res?.updated_plan?.id) {
        const up = res.updated_plan;
        qc.setQueryData<PmPlanRecord[]>(['pm_plans'], (curr) =>
          Array.isArray(curr)
            ? curr.map((p) =>
                p.id === up.id
                  ? { ...up, frekuensi: normalizePmFrequency(up.frekuensi, up.catatan) }
                  : p
              )
            : curr
        );
      }
      if (res?.updated_revision?.id) {
        const ur = res.updated_revision;
        qc.setQueryData<PmScheduleRevision[]>(['pm_schedule_revisions'], (curr) => {
          const list = (Array.isArray(curr) ? curr : []).filter(
            (r) => !r.id.startsWith('opt-rev-') && r.id !== ur.id
          );
          return [ur, ...list];
        });
      }
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['pm_plans'] });
      qc.invalidateQueries({ queryKey: ['pm_schedule_revisions'] });
      qc.invalidateQueries({ queryKey: ['pm_histories'] });
      qc.invalidateQueries({ queryKey: ['lbi_item_card_history'] });
      qc.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

export function useSuperAdminUndoPmReschedule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (snapshot: SuperAdminRescheduleUndoSnapshot) => {
      const { data, error } = await supabase.rpc('rpc_super_admin_undo_pm_reschedule', {
        p_snapshot: snapshot,
      });
      if (error) throw error;
      return data as { ok: boolean; restored: boolean };
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['pm_plans'] });
      qc.invalidateQueries({ queryKey: ['pm_schedule_revisions'] });
      qc.invalidateQueries({ queryKey: ['pm_histories'] });
      qc.invalidateQueries({ queryKey: ['lbi_item_card_history'] });
      qc.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

export function useSavePmRevision() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      id?: string;
      plan_id?: string | null;
      asset_id?: string | null;
      lokasi?: string;
      mesin?: string;
      frekuensi?: string;
      tgl_dalam_jendela?: string;
      tgl_revisi?: string;
      alasan?: string;
      diajukan_oleh?: string;
      status_manual?: 'Menunggu Persetujuan' | 'Disetujui' | 'Ditolak';
      disetujui_oleh?: string;
    }) => {
      if (payload.id) {
        const { error } = await supabase
          .from('pm_schedule_revisions')
          .update({
            status_manual: payload.status_manual,
            disetujui_oleh: payload.disetujui_oleh || '',
            tgl_persetujuan: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq('id', payload.id);
        if (error) throw error;
      } else {
        const code = `PMR-${String(Date.now()).slice(-5)}`;
        const { error } = await supabase.from('pm_schedule_revisions').insert([
          {
            revision_code: code,
            plan_id: payload.plan_id || null,
            asset_id: payload.asset_id || null,
            lokasi: payload.lokasi || 'Mesin LBI 1',
            mesin: payload.mesin || '',
            frekuensi: payload.frekuensi || 'Bulanan',
            tgl_dalam_jendela: payload.tgl_dalam_jendela,
            tgl_revisi: payload.tgl_revisi,
            alasan: payload.alasan || '',
            diajukan_oleh: payload.diajukan_oleh || '',
            status_manual: 'Menunggu Persetujuan',
          },
        ]);
        if (error) throw error;
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pm_schedule_revisions'] });
    },
  });
}

// ============================================================================
// 4. INVENTARIS ALAT (TOOL LOANS) & PAPAN INFO (ANNOUNCEMENTS)
// ============================================================================
export function useToolLoans() {
  return useQuery({
    queryKey: ['tool_loans'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('tool_loans')
        .select(
          'id, loan_code, tool_id, kode_alat, nama_alat, qty, peminjam_user_id, peminjam_nama, keperluan, work_order_id, no_wo, pinjam_pada, rencana_kembali, kembali_pada, kondisi_kembali, catatan, dicatat_oleh, diterima_oleh, status'
        )
        .order('pinjam_pada', { ascending: false })
        .limit(300);
      if (error) throw error;
      return (data || []) as ToolLoanRecord[];
    },
  });
}

export function useBorrowOrReturnTool() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      action: 'borrow' | 'return';
      tool_id?: string;
      loan_id?: string;
      qty?: number;
      peminjam_user_id?: string | null;
      peminjam_nama?: string;
      keperluan?: string;
      work_order_id?: string | null;
      no_wo?: string;
      rencana_kembali?: string | null;
      kondisi_kembali?: 'Baik' | 'Perlu Perbaikan' | 'Rusak';
      catatan?: string;
    }) => {
      const { data, error } = await supabase.rpc('rpc_borrow_or_return_tool', {
        p_action: params.action,
        p_tool_id: params.tool_id || null,
        p_loan_id: params.loan_id || null,
        p_qty: params.qty ?? 1,
        p_peminjam_user_id: params.peminjam_user_id || null,
        p_peminjam_nama: params.peminjam_nama || '',
        p_keperluan: params.keperluan || '',
        p_work_order_id: params.work_order_id || null,
        p_no_wo: params.no_wo || '',
        p_rencana_kembali: params.rencana_kembali || null,
        p_kondisi_kembali: params.kondisi_kembali || 'Baik',
        p_catatan: params.catatan || '',
      });
      if (error) throw error;
      return data as { id: string; loan_code: string; status: string };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tool_loans'] });
      qc.invalidateQueries({ queryKey: ['tools_master'] });
    },
  });
}

export function useCreateToolFromLoan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      kode_alat: string;
      nama_alat: string;
      kategori: string;
      lokasi_simpan: string;
      jumlah_total: number;
      kondisi: 'Baik' | 'Perlu Perbaikan' | 'Rusak';
      catatan?: string;
    }) => {
      const { data, error } = await supabase.rpc('rpc_create_tool_from_loan', {
        p_kode_alat: params.kode_alat,
        p_nama_alat: params.nama_alat,
        p_kategori: params.kategori,
        p_lokasi_simpan: params.lokasi_simpan,
        p_jumlah_total: params.jumlah_total,
        p_kondisi: params.kondisi,
        p_catatan: params.catatan || '',
      });
      if (error) throw error;
      return data as string;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tools_master'] });
    },
  });
}

export function useAnnouncements() {
  return useQuery({
    queryKey: ['announcements'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('announcements')
        .select('id, announcement_code, judul, isi, level, is_pinned, berlaku_sampai, created_by_name, created_at')
        .order('is_pinned', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(20);
      if (error) throw error;
      return (data || []) as AnnouncementRecord[];
    },
  });
}

export function useSaveAnnouncement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      judul: string;
      isi: string;
      level: 'info' | 'waspada' | 'kritis';
      is_pinned?: boolean;
      berlaku_sampai?: string | null;
      created_by?: string;
      created_by_name: string;
    }) => {
      const code = `INFO-${String(Date.now()).slice(-6)}`;
      const { error } = await supabase.from('announcements').insert([
        {
          announcement_code: code,
          judul: payload.judul.trim(),
          isi: payload.isi.trim(),
          level: payload.level,
          is_pinned: payload.is_pinned ?? true,
          berlaku_sampai: payload.berlaku_sampai || null,
          created_by: payload.created_by || null,
          created_by_name: payload.created_by_name,
        },
      ]);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['announcements'] });
    },
  });
}

function getMaintenanceActorLabel(): string {
  const user = useTabStore.getState().currentUser;
  if (!user) return 'Admin';
  if (user.full_name && user.username) return `${user.full_name} (${user.username})`;
  return user.full_name || user.username || user.id;
}

/**
 * Soft delete Work Order (eksklusif Admin & Super Admin; dijaga RLS + trigger audit_logs).
 */
export function useDeleteWorkOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (woId: string) => {
      const { error } = await supabase
        .from('work_orders')
        .update({
          deleted_at: new Date().toISOString(),
          deleted_by: getMaintenanceActorLabel(),
        })
        .eq('id', woId);
      if (error) throw error;
      return woId;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['work_orders'] });
      qc.invalidateQueries({ queryKey: ['work_orders_deleted'] });
      qc.invalidateQueries({ queryKey: ['technician_kpi_events'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      qc.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

/**
 * Daftar Data Terhapus Work Order (khusus Super Admin).
 */
export function useDeletedWorkOrders(enabled = false) {
  return useQuery({
    queryKey: ['work_orders_deleted'],
    enabled,
    staleTime: 1000 * 60,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('work_orders')
        .select(
          `
          id, wo_number, asset_id, objek_non_mesin, departemen, lokasi_wo, sumber,
          priority, status, problem_description, created_at, deleted_at, deleted_by,
          master_assets ( asset_code, asset_name, facility, lokasi )
        `
        )
        .not('deleted_at', 'is', null)
        .order('deleted_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      return (data || []).map((row) => ({
        ...row,
        master_assets: pickOne(
          row.master_assets as
            | { asset_code: string; asset_name: string; facility: string; lokasi: string }
            | { asset_code: string; asset_name: string; facility: string; lokasi: string }[]
            | null
        ),
      })) as Array<
        Pick<
          WorkOrderV4,
          | 'id'
          | 'wo_number'
          | 'asset_id'
          | 'objek_non_mesin'
          | 'departemen'
          | 'lokasi_wo'
          | 'sumber'
          | 'priority'
          | 'status'
          | 'problem_description'
          | 'created_at'
          | 'master_assets'
        > & { deleted_at: string | null; deleted_by: string | null }
      >;
    },
  });
}

/**
 * Pulihkan (Restore) Work Order yang ter-soft delete (khusus Super Admin).
 */
export function useRestoreWorkOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (woId: string) => {
      const { error } = await supabase
        .from('work_orders')
        .update({
          deleted_at: null,
          deleted_by: null,
        })
        .eq('id', woId);
      if (error) throw error;
      return woId;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['work_orders'] });
      qc.invalidateQueries({ queryKey: ['work_orders_deleted'] });
      qc.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}
