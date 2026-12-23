import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import type { UserRole } from '../stores/useTabStore';
import { withUploadGuard } from '../stores/useUploadGuardStore';
import { isAdminOrSuper } from '../lib/rbac';

const DEFAULT_STALE_TIME = 1000 * 60 * 5;

export type NewItemPrStatus =
  | 'DRAFT'
  | 'Menunggu Verifikasi'
  | 'Diproses PR'
  | 'Selesai'
  | 'Ditolak'
  | 'Diproses Admin'
  | 'Sudah Diajukan PR';

export type NewItemPriority = 'Normal' | 'Urgent' | 'Emergency';
export type NewItemFotoInfo = 'Sudah' | 'Belum';

export interface NewItemPrItemRecord {
  id: string;
  request_id: string;
  line_no: number;
  nama_spek: string;
  part_no_merk: string;
  asset_id: string | null;
  mesin_unit: string;
  jenis_kebutuhan: string;
  qty_diminta: number;
  satuan: string;
  prioritas: NewItemPriority;
  foto_info_grup: NewItemFotoInfo;
  admin_pr_status: string;
  keterangan: string;
  registered_sparepart_id?: string | null;
  registered_part_code?: string;
  registered_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface NewItemPrRecord {
  id: string;
  request_code: string;
  doc_no: string;
  rev_no: string;
  rev_date: string;
  request_date: string;
  operational_date?: string | null;
  shift: number;
  shift_code: string;
  shift_label: string;
  technician_id: string | null;
  technician_name: string;
  ref_mode: 'manual' | 'auto';
  ref_type: '' | 'WO' | 'PM';
  ref_wo_id: string | null;
  ref_pm_plan_id: string | null;
  ref_pm_history_id: string | null;
  wo_pm_number: string;
  status: NewItemPrStatus;
  edit_count: number;
  last_edited_at: string | null;
  last_edited_by: string | null;
  tech_signature_path: string;
  tech_signature_url: string;
  tech_signed_at: string;
  coordinator_user_id: string | null;
  coordinator_name: string;
  coordinator_signature_path: string;
  coordinator_signature_url: string;
  coordinator_signed_at: string | null;
  verified_at: string | null;
  admin_notes: string;
  draft_payload?: Record<string, unknown> | null;
  created_by: string | null;
  created_by_name: string;
  created_at: string;
  updated_at: string;
  items: NewItemPrItemRecord[];
}

export interface NewItemPrItemInput {
  id?: string;
  nama_spek: string;
  part_no_merk: string;
  asset_id: string | null;
  mesin_unit: string;
  jenis_kebutuhan: string;
  qty_diminta: number;
  satuan: string;
  prioritas: NewItemPriority;
  foto_info_grup: NewItemFotoInfo;
  admin_pr_status?: string;
  keterangan: string;
}

export interface CreateNewItemPrPayload {
  request_date: string;
  shift: number;
  shift_code: string;
  shift_label: string;
  technician_id: string | null;
  technician_name: string;
  ref_mode: 'manual' | 'auto';
  ref_type: '' | 'WO' | 'PM';
  ref_wo_id: string | null;
  ref_pm_plan_id: string | null;
  ref_pm_history_id: string | null;
  wo_pm_number: string;
  tech_signature_path: string;
  tech_signature_url: string;
  doc_no?: string;
  rev_no?: string;
  rev_date?: string;
  items: NewItemPrItemInput[];
  draft_id?: string | null;
}

export interface SaveNewItemPrDraftPayload {
  operational_date: string;
  shift: number;
  shift_code: string;
  shift_label: string;
  technician_id: string | null;
  technician_name: string;
  ref_mode: 'manual' | 'auto';
  ref_type: '' | 'WO' | 'PM';
  ref_wo_id: string | null;
  ref_pm_plan_id: string | null;
  ref_pm_history_id: string | null;
  wo_pm_number: string;
  draft_payload: Record<string, unknown>;
  draft_id?: string | null;
}

export interface UpdateNewItemPrPayload {
  request_id: string;
  request_date: string;
  shift: number;
  shift_code: string;
  shift_label: string;
  technician_id: string | null;
  technician_name: string;
  ref_mode: 'manual' | 'auto';
  ref_type: '' | 'WO' | 'PM';
  ref_wo_id: string | null;
  ref_pm_plan_id: string | null;
  ref_pm_history_id: string | null;
  wo_pm_number: string;
  tech_signature_path?: string | null;
  tech_signature_url?: string | null;
  doc_no?: string | null;
  rev_no?: string | null;
  rev_date?: string | null;
  admin_notes?: string | null;
  items: NewItemPrItemInput[];
}

export interface VerifyNewItemPrPayload {
  request_id: string;
  status: NewItemPrStatus;
  coordinator_name: string;
  coordinator_signature_path?: string | null;
  coordinator_signature_url?: string | null;
  admin_notes: string;
  doc_no: string;
  rev_no: string;
  rev_date: string;
  item_updates: Array<{ id: string; admin_pr_status: string }>;
}

const SUPABASE_ORIGIN = (() => {
  try {
    return new URL(import.meta.env.VITE_SUPABASE_URL || '').origin;
  } catch {
    return '';
  }
})();

export function resolveSignatureImageUrl(pathOrUrl?: string | null, fallbackUrl?: string | null): string {
  const storagePath = (pathOrUrl || '').trim();
  if (
    storagePath &&
    !storagePath.includes('..') &&
    !/^https?:\/\//i.test(storagePath) &&
    !storagePath.startsWith('data:')
  ) {
    return supabase.storage.from('cmms-signatures').getPublicUrl(storagePath).data.publicUrl;
  }

  const candidate = (fallbackUrl || '').trim() || storagePath;
  if (!candidate) return '';

  if (/^data:image\/(png|jpeg|jpg|webp);base64,/i.test(candidate)) {
    return candidate;
  }

  try {
    const parsed = new URL(candidate);
    if (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      SUPABASE_ORIGIN &&
      parsed.origin === SUPABASE_ORIGIN
    ) {
      return candidate;
    }
  } catch {
    // non-URL fallback
  }

  return '';
}

export function normalizeDisplayStatus(status: NewItemPrStatus): string {
  if (status === 'Diproses Admin') return 'Diproses PR';
  if (status === 'Sudah Diajukan PR') return 'Selesai';
  return status;
}

export function getHighestPriority(items: Array<{ prioritas?: NewItemPriority | string }>): NewItemPriority {
  let rank = 0;
  for (const it of items) {
    if (it.prioritas === 'Emergency') return 'Emergency';
    if (it.prioritas === 'Urgent') rank = Math.max(rank, 1);
  }
  return rank === 1 ? 'Urgent' : 'Normal';
}

export function formatWibDateTimeFromIso(iso?: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
  return `${get('day')}/${get('month')}/${get('year')} ${get('hour')}:${get('minute')} WIB`;
}

export function toWibIsoDateFromIso(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/**
 * Evaluasi izin edit pada baris permintaan barang baru selaras 100% dengan RPC server:
 * - Admin / Super Admin: edit tanpa batas.
 * - Teknisi / operasional: maks. 1x edit (`edit_count < 1`) dan belum diverifikasi Admin/Koordinator.
 */
export function evaluateEditPermission(
  record: NewItemPrRecord,
  role?: UserRole | null,
  currentUserId?: string | null
): { canEdit: boolean; reason?: string } {
  if (record.status === 'DRAFT') {
    return { canEdit: false, reason: 'Gunakan Lanjutkan Draft untuk menyelesaikan form.' };
  }

  if (isAdminOrSuper(role)) {
    return { canEdit: true };
  }

  if (role === 'viewer' || role === 'manager' || role === 'direksi' || !role) {
    return { canEdit: false, reason: 'Mode baca saja (Read-Only).' };
  }

  if (
    record.status !== 'Menunggu Verifikasi' ||
    Boolean(record.verified_at) ||
    Boolean(record.coordinator_signature_path)
  ) {
    return { canEdit: false, reason: 'Sudah diverifikasi / diproses Admin.' };
  }

  if ((record.edit_count ?? 0) >= 1) {
    return { canEdit: false, reason: 'Batas edit Teknisi (1x) sudah terpakai.' };
  }

  if (record.created_by && currentUserId && record.created_by !== currentUserId) {
    return { canEdit: false, reason: 'Hanya pembuat permintaan yang dapat mengedit.' };
  }

  return { canEdit: true };
}

export function useNewItemPurchaseRequests(limit = 300) {
  return useQuery({
    queryKey: ['new_item_purchase_requests', limit],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('new_item_purchase_requests')
        .select(
          `
          id, request_code, doc_no, rev_no, rev_date, request_date, operational_date,
          shift, shift_code, shift_label, technician_id, technician_name,
          ref_mode, ref_type, ref_wo_id, ref_pm_plan_id, ref_pm_history_id, wo_pm_number,
          status, edit_count, last_edited_at, last_edited_by,
          tech_signature_path, tech_signature_url, tech_signed_at,
          coordinator_user_id, coordinator_name, coordinator_signature_path, coordinator_signature_url,
          coordinator_signed_at, verified_at, admin_notes, draft_payload,
          created_by, created_by_name, created_at, updated_at,
          new_item_purchase_request_items (
            id, request_id, line_no, nama_spek, part_no_merk, asset_id, mesin_unit,
            jenis_kebutuhan, qty_diminta, satuan, prioritas, foto_info_grup,
            admin_pr_status, keterangan, registered_sparepart_id, registered_part_code, registered_at,
            created_at, updated_at
          )
        `
        )
        .order('created_at', { ascending: false })
        .limit(limit);

      if (error) throw error;

      return ((data || []) as Array<Record<string, unknown>>).map((row) => {
        const rawItems = Array.isArray(row.new_item_purchase_request_items)
          ? (row.new_item_purchase_request_items as Array<Record<string, unknown>>)
          : [];
        const items: NewItemPrItemRecord[] = rawItems
          .map((it) => ({
            ...(it as unknown as NewItemPrItemRecord),
            qty_diminta: Number(it.qty_diminta ?? 0),
          }))
          .sort((a, b) => a.line_no - b.line_no);

        const clean = { ...row };
        delete clean.new_item_purchase_request_items;

        return {
          ...(clean as unknown as Omit<NewItemPrRecord, 'items'>),
          edit_count: Number(row.edit_count ?? 0),
          shift: Number(row.shift ?? 1),
          items,
        } as NewItemPrRecord;
      });
    },
  });
}

/**
 * Counter pengajuan berstatus 'Menunggu Verifikasi' untuk badge sidebar Admin & Super Admin.
 */
export function usePendingNewItemPrCount(enabled = true) {
  return useQuery({
    queryKey: ['new_item_purchase_requests', 'pending_count'],
    enabled,
    staleTime: 1000 * 30,
    refetchInterval: 1000 * 60,
    queryFn: async () => {
      const { count, error } = await supabase
        .from('new_item_purchase_requests')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'Menunggu Verifikasi');
      if (error) return 0;
      return count || 0;
    },
  });
}

export function useCreateNewItemPr() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: CreateNewItemPrPayload) => {
      return withUploadGuard(async () => {
        const { data, error } = await supabase.rpc('rpc_create_new_item_pr', {
          p_request_date: payload.request_date,
          p_shift: payload.shift,
          p_shift_code: payload.shift_code,
          p_shift_label: payload.shift_label,
          p_technician_id: payload.technician_id || null,
          p_technician_name: payload.technician_name,
          p_ref_mode: payload.ref_mode,
          p_ref_type: payload.ref_type,
          p_ref_wo_id: payload.ref_wo_id || null,
          p_ref_pm_plan_id: payload.ref_pm_plan_id || null,
          p_ref_pm_history_id: payload.ref_pm_history_id || null,
          p_wo_pm_number: payload.wo_pm_number,
          p_tech_signature_path: payload.tech_signature_path,
          p_tech_signature_url: payload.tech_signature_url,
          p_doc_no: payload.doc_no || '',
          p_rev_no: payload.rev_no || '',
          p_rev_date: payload.rev_date || '',
          p_items: payload.items,
          p_draft_id: payload.draft_id || null,
        });
        if (error) throw error;
        return data as { id: string; request_code: string; item_count: number };
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['new_item_purchase_requests'] });
      qc.invalidateQueries({ queryKey: ['shift_drafts_banner'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useSaveNewItemPrDraft() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: SaveNewItemPrDraftPayload) => {
      const { data, error } = await supabase.rpc('rpc_save_new_item_pr_draft', {
        p_operational_date: payload.operational_date,
        p_shift: payload.shift,
        p_shift_code: payload.shift_code,
        p_shift_label: payload.shift_label,
        p_technician_id: payload.technician_id || null,
        p_technician_name: payload.technician_name,
        p_ref_mode: payload.ref_mode,
        p_ref_type: payload.ref_type,
        p_ref_wo_id: payload.ref_wo_id || null,
        p_ref_pm_plan_id: payload.ref_pm_plan_id || null,
        p_ref_pm_history_id: payload.ref_pm_history_id || null,
        p_wo_pm_number: payload.wo_pm_number,
        p_draft_payload: payload.draft_payload,
        p_draft_id: payload.draft_id || null,
      });
      if (error) throw error;
      return data as { id: string; request_code: string; item_count: number };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['new_item_purchase_requests'] });
      qc.invalidateQueries({ queryKey: ['shift_drafts_banner'] });
    },
  });
}

export function useUpdateNewItemPr() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: UpdateNewItemPrPayload) => {
      return withUploadGuard(async () => {
        const { data, error } = await supabase.rpc('rpc_update_new_item_pr', {
          p_request_id: payload.request_id,
          p_request_date: payload.request_date,
          p_shift: payload.shift,
          p_shift_code: payload.shift_code,
          p_shift_label: payload.shift_label,
          p_technician_id: payload.technician_id || null,
          p_technician_name: payload.technician_name,
          p_ref_mode: payload.ref_mode,
          p_ref_type: payload.ref_type,
          p_ref_wo_id: payload.ref_wo_id || null,
          p_ref_pm_plan_id: payload.ref_pm_plan_id || null,
          p_ref_pm_history_id: payload.ref_pm_history_id || null,
          p_wo_pm_number: payload.wo_pm_number,
          p_tech_signature_path: payload.tech_signature_path ?? null,
          p_tech_signature_url: payload.tech_signature_url ?? null,
          p_doc_no: payload.doc_no ?? null,
          p_rev_no: payload.rev_no ?? null,
          p_rev_date: payload.rev_date ?? null,
          p_admin_notes: payload.admin_notes ?? null,
          p_items: payload.items,
        });
        if (error) throw error;
        return data as { id: string; request_code: string; edit_count: number; item_count: number };
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['new_item_purchase_requests'] });
    },
  });
}

export function useVerifyNewItemPr() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: VerifyNewItemPrPayload) => {
      return withUploadGuard(async () => {
        const { data, error } = await supabase.rpc('rpc_verify_new_item_pr', {
          p_request_id: payload.request_id,
          p_status: payload.status,
          p_coordinator_name: payload.coordinator_name,
          p_coordinator_signature_path: payload.coordinator_signature_path ?? null,
          p_coordinator_signature_url: payload.coordinator_signature_url ?? null,
          p_admin_notes: payload.admin_notes,
          p_doc_no: payload.doc_no,
          p_rev_no: payload.rev_no,
          p_rev_date: payload.rev_date,
          p_item_updates: payload.item_updates,
        });
        if (error) throw error;
        return data as { id: string; request_code: string; status: NewItemPrStatus };
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['new_item_purchase_requests'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useLinkNewItemRegisteredSparepart() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: { item_id: string; sparepart_id: string }) => {
      const { data, error } = await supabase.rpc('rpc_link_new_item_registered_sparepart', {
        p_item_id: params.item_id,
        p_sparepart_id: params.sparepart_id,
      });
      if (error) throw error;
      return data as {
        item_id: string;
        sparepart_id: string;
        part_code: string;
        part_name: string;
      };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['new_item_purchase_requests'] });
      qc.invalidateQueries({ queryKey: ['spareparts'] });
    },
  });
}

export function useDeleteNewItemPr() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (requestId: string) => {
      const { data, error } = await supabase.rpc('rpc_delete_new_item_pr', {
        p_request_id: requestId,
      });
      if (error) throw error;
      return data as { deleted_id: string; request_code: string };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['new_item_purchase_requests'] });
      qc.invalidateQueries({ queryKey: ['shift_drafts_banner'] });
    },
  });
}
