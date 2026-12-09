import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import type { MasterAssetFull } from './useMasterDatabaseQueries';
import type {
  PmHistoryRecord,
  PmPlanRecord,
  PmScheduleRevision,
} from './useMaintenanceQueries';
import type { PmDisplayMode } from '../utils/pmScheduleEngine';

const DEFAULT_STALE_TIME = 1000 * 60 * 5;

export type PmQrPeriodeType = 'pilih_bulan' | 'semua_bulan';

export interface PmQrMonitorRecord {
  id: string;
  kode: string;
  nama: string;
  periode_type: PmQrPeriodeType;
  periode: string;
  tahun: number | null;
  bulan: number | null;
  lokasi: string;
  building_id: string | null;
  room_id: string | null;
  area_label: string;
  mode: PmDisplayMode;
  boleh_ganti_mode: boolean;
  is_active: boolean;
  created_by: string | null;
  created_by_name: string;
  created_at: string;
  updated_at: string;
}

export interface SavePmQrMonitorPayload {
  id?: string;
  nama: string;
  periode_type: PmQrPeriodeType;
  tahun: number | null;
  bulan: number | null;
  lokasi: string;
  building_id: string | null;
  room_id: string | null;
  area_label: string;
  mode: PmDisplayMode;
  boleh_ganti_mode: boolean;
  is_active: boolean;
}

export interface PublicPmQrScheduleResponse {
  found: boolean;
  is_active: boolean;
  server_wib_date: string;
  effective_year?: number;
  monitor?: {
    id: string;
    kode: string;
    nama: string;
    periode_type: PmQrPeriodeType;
    periode: string;
    tahun: number | null;
    bulan: number | null;
    lokasi: string;
    building_id: string | null;
    room_id: string | null;
    area_label: string;
    mode: PmDisplayMode;
    boleh_ganti_mode: boolean;
    is_active: boolean;
  };
  assets?: MasterAssetFull[];
  plans?: PmPlanRecord[];
  histories?: PmHistoryRecord[];
  revisions?: PmScheduleRevision[];
}

export function extractSupabaseErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'object' && err !== null) {
    const rec = err as Record<string, unknown>;
    const msg = typeof rec.message === 'string' ? rec.message.trim() : '';
    const details = typeof rec.details === 'string' ? rec.details.trim() : '';
    const hint = typeof rec.hint === 'string' ? rec.hint.trim() : '';
    if (msg) {
      const extra = [details, hint].filter(Boolean).join(' — ');
      return extra ? `${msg} (${extra})` : msg;
    }
  }
  return fallback;
}

export function buildPublicPmQrUrl(kode: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/q/pm/${encodeURIComponent(kode.trim())}`;
}

export function readInitialPublicPmQrRoute(): { active: boolean; qrCode: string } {
  if (typeof window === 'undefined') return { active: false, qrCode: '' };
  const match = /^\/q\/pm\/([^/]+)\/?$/i.exec(window.location.pathname);
  if (!match) return { active: false, qrCode: '' };
  let qrCode = match[1];
  try {
    qrCode = decodeURIComponent(match[1]);
  } catch {
    // keep raw token
  }
  return { active: true, qrCode: qrCode.trim() };
}

export function usePmQrMonitors() {
  return useQuery({
    queryKey: ['pm_qr_monitors'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('pm_qr_monitors')
        .select(
          `id, kode, nama, periode_type, periode, tahun, bulan, lokasi, building_id, room_id, area_label, mode, boleh_ganti_mode, is_active, created_by, created_by_name, created_at, updated_at`
        )
        .order('created_at', { ascending: false })
        .limit(300);
      if (error) throw error;
      return (data || []).map((row) => ({
        ...row,
        periode_type: row.periode_type === 'semua_bulan' ? 'semua_bulan' : 'pilih_bulan',
        mode: row.mode === 'rencana' ? 'rencana' : 'lengkap',
        area_label: row.area_label || 'Semua Area / Ruangan',
        created_by_name: row.created_by_name || '',
      })) as PmQrMonitorRecord[];
    },
  });
}

export function useSavePmQrMonitor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: SavePmQrMonitorPayload) => {
      const { data, error } = await supabase.rpc('rpc_save_pm_qr_monitor', {
        p_payload: payload,
      });
      if (error) throw error;
      return data as PmQrMonitorRecord;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pm_qr_monitors'] });
      qc.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

export function useRegeneratePmQrCode() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await supabase.rpc('rpc_regenerate_pm_qr_code', {
        p_id: id,
      });
      if (error) throw error;
      return data as PmQrMonitorRecord;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pm_qr_monitors'] });
      qc.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

export function useDeletePmQrMonitor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('pm_qr_monitors').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pm_qr_monitors'] });
    },
  });
}

export function usePublicPmQrSchedule(qrCode: string, selectedYear: number | null) {
  return useQuery({
    queryKey: ['public_pm_qr_schedule', qrCode, selectedYear ?? 'auto'],
    enabled: Boolean(qrCode.trim()),
    staleTime: 1000 * 60 * 2,
    retry: 1,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('rpc_get_public_pm_qr_schedule', {
        p_kode: qrCode.trim(),
        p_year: selectedYear,
      });
      if (error) throw error;
      return data as PublicPmQrScheduleResponse;
    },
  });
}
