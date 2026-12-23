import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { withUploadGuard } from '../stores/useUploadGuardStore';
import { isAdminOrSuper } from '../lib/rbac';
import type { UserRole } from '../stores/useTabStore';
import {
  DEFAULT_ESCALATION_MESSAGE,
  DEFAULT_WA_ESCALATION_CONTACTS,
  normalizeWaPhoneNumber,
  type MonitoringWaContact,
  type MonitoringWaSettings,
} from '../config/monitoringReportConfig';
import {
  DEFAULT_ENERGY_FORMULAS,
  DEFAULT_ENERGY_TARIFFS,
  ENERGY_SUPPORT_NON_CUMULATIVE_CODES,
  isElectricityMeterCode,
  normalizeCtFactors,
  normalizeFormulaList,
  normalizeTariffConfig,
  toStrictFiniteNumber,
  type EnergyCtFactors,
  type EnergyFormulaDef,
  type EnergyTariffConfig,
} from '../utils/energyFormulaEngine';

export type MonitoringStatusIsian = 'Normal' | 'Waspada' | 'Bahaya' | 'OFF';
export type MonitoringTipeInput = 'angka' | 'dropdown' | 'pilihan';
export type MonitoringJenisShift = 'sebagian' | 'penuh';
export type MonitoringMode = 'Normal' | 'Test';
export type MonitoringSourceType = 'Data Grup WA' | 'Input Monitoring Web';
export type MonitoringAreaZone = 'Area Luar' | 'Area Dalam';
export type MonitoringZoneProgressStatus = 'belum' | 'sedang_diisi' | 'selesai';
export type MonitoringZoneScope = 'Area Luar' | 'Area Dalam' | 'Semua Area';

export function inferMonitoringSourceType(row: {
  source_type?: string | null;
  batch_code?: string | null;
  alasan_koreksi?: string | null;
  catatan?: string | null;
}): MonitoringSourceType {
  if (row.source_type === 'Data Grup WA' || row.source_type === 'Input Monitoring Web') {
    return row.source_type;
  }
  const bc = String(row.batch_code || '');
  const al = String(row.alasan_koreksi || '');
  const ct = String(row.catatan || '');
  if (bc.startsWith('BWA') || /paste laporan wa/i.test(al) || /paste laporan wa/i.test(ct)) {
    return 'Data Grup WA';
  }
  return 'Input Monitoring Web';
}

export interface MonitoringItem {
  id: string;
  code: string;
  name: string;
  group_name: string;
  sub_group: string;
  category: 'suhu' | 'energi';
  area_zone: MonitoringAreaZone;
  unit: string;
  min_val: number | null;
  max_val: number | null;
  margin: number;
  sort_order: number;
  input_order: number;
  report_order: number;
  is_active: boolean;
  tipe_input: MonitoringTipeInput;
  opsi: string;
  desimal: number;
  kumulatif: boolean;
  jenis_shift: MonitoringJenisShift;
  ct_factor?: number;
}

export interface ConnectedShiftModules {
  wo: boolean;
  activity: boolean;
  pm: boolean;
  suhu: boolean;
}

export type ModuleWindowKey = keyof ConnectedShiftModules;

export interface ModuleFillWindow {
  enabled: boolean;
  fill_start: string;
  fill_end: string;
  extend_minutes?: number;
}

export type ModuleWindowsMap = Record<ModuleWindowKey, ModuleFillWindow>;

export const DEFAULT_CONNECTED_MODULES: ConnectedShiftModules = {
  wo: true,
  activity: true,
  pm: true,
  suhu: true,
};

export function createDefaultModuleWindows(
  startTime: string,
  endTime: string,
  connected: ConnectedShiftModules = DEFAULT_CONNECTED_MODULES,
  defaultSuhuExtend = 15
): ModuleWindowsMap {
  const s = String(startTime || '07:00').slice(0, 5);
  const e = String(endTime || '15:00').slice(0, 5);
  return {
    wo: { enabled: connected.wo !== false, fill_start: s, fill_end: e, extend_minutes: 0 },
    activity: {
      enabled: connected.activity !== false,
      fill_start: s,
      fill_end: e,
      extend_minutes: 0,
    },
    pm: { enabled: connected.pm !== false, fill_start: s, fill_end: e, extend_minutes: 0 },
    suhu: {
      enabled: connected.suhu !== false,
      fill_start: s,
      fill_end: e,
      extend_minutes: defaultSuhuExtend,
    },
  };
}

export interface ShiftSchedule {
  shift: number;
  label: string;
  start_time: string;
  end_time: string;
  deadline_time: string;
  edit_window_minutes: number;
  versi_jadwal: number;
  is_active: boolean;
  connected_modules: ConnectedShiftModules;
  module_windows: ModuleWindowsMap;
}

/**
 * Menghitung Deadline Isi otomatis: Jam Selesai + Waktu Edit (menit) + Extend Waktu (menit).
 */
export function computeDeadlineTime(
  endTime: string,
  editMinutes: number,
  extendMinutes: number = 0
): string {
  const parts = String(endTime || '').slice(0, 5).split(':').map(Number);
  const hh = parts[0];
  const mm = parts[1];
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return endTime || '--:--';
  const totalAdd =
    Math.max(0, Math.round(editMinutes || 0)) + Math.max(0, Math.round(extendMinutes || 0));
  const totalMins = (((hh * 60 + mm + totalAdd) % 1440) + 1440) % 1440;
  const outH = String(Math.floor(totalMins / 60)).padStart(2, '0');
  const outM = String(totalMins % 60).padStart(2, '0');
  return `${outH}:${outM}`;
}

function normalizeConnectedModules(raw: unknown): ConnectedShiftModules {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_CONNECTED_MODULES };
  const obj = raw as Record<string, unknown>;
  return {
    wo: obj.wo !== false,
    activity: obj.activity !== false,
    pm: obj.pm !== false,
    suhu: obj.suhu !== false,
  };
}

function normalizeModuleWindows(
  raw: unknown,
  startTime: string,
  endTime: string,
  connected: ConnectedShiftModules,
  defaultSuhuExtend = 15
): ModuleWindowsMap {
  const fallback = createDefaultModuleWindows(startTime, endTime, connected, defaultSuhuExtend);
  if (!raw || typeof raw !== 'object') return fallback;
  const obj = raw as Record<string, unknown>;
  const pick = (k: ModuleWindowKey): ModuleFillWindow => {
    const entry = obj[k];
    if (!entry || typeof entry !== 'object') return fallback[k];
    const e = entry as Record<string, unknown>;
    const rawExt = e.extend_minutes;
    const ext =
      typeof rawExt === 'number' && Number.isFinite(rawExt)
        ? Math.max(0, Math.min(240, Math.round(rawExt)))
        : typeof rawExt === 'string' && rawExt.trim() !== '' && Number.isFinite(Number(rawExt))
        ? Math.max(0, Math.min(240, Math.round(Number(rawExt))))
        : fallback[k].extend_minutes ?? 0;
    return {
      enabled: e.enabled !== false,
      fill_start: String(e.fill_start || fallback[k].fill_start).slice(0, 5),
      fill_end: String(e.fill_end || fallback[k].fill_end).slice(0, 5),
      extend_minutes: ext,
    };
  };
  return {
    wo: pick('wo'),
    activity: pick('activity'),
    pm: pick('pm'),
    suhu: pick('suhu'),
  };
}

export interface ShiftExtendOverride {
  id: string;
  tanggal: string;
  shift: number;
  extend_menit: number;
  alasan: string;
  created_by_name: string;
  created_at: string;
}

export interface MonitoringSnapshotRow {
  item_id: string;
  code: string;
  name: string;
  group_name: string;
  sub_group: string;
  category: 'suhu' | 'energi';
  tipe_input: MonitoringTipeInput;
  unit: string;
  min_val: number | null;
  max_val: number | null;
  margin: number;
  kumulatif: boolean;
  jenis_shift: MonitoringJenisShift;
  sort_order: number;
  latest_value: number | null;
  latest_value_text: string | null;
  latest_status: MonitoringStatusIsian | null;
  latest_photo_url: string | null;
  latest_log_date: string | null;
  latest_shift: number | null;
  latest_submitted_by: string | null;
  latest_submitted_at: string | null;
  ct_factor?: number | null;
  latest_source_type?: MonitoringSourceType | null;
}

export interface MonitoringLogEnhanced {
  id: string;
  log_date: string;
  shift: number;
  operational_date?: string | null;
  shift_code?: string | null;
  status?: 'DRAFT' | 'SUBMITTED';
  pic_suhu_id?: string | null;
  pic_suhu_name?: string;
  pic_energi_id?: string | null;
  pic_energi_name?: string;
  draft_payload?: Record<string, unknown> | null;
  submitted_by: string;
  submitted_at: string;
  monitoring_started_at?: string | null;
  monitoring_submitted_at?: string | null;
  area_luar_status?: MonitoringZoneProgressStatus;
  area_dalam_status?: MonitoringZoneProgressStatus;
  area_luar_started_at?: string | null;
  area_luar_completed_at?: string | null;
  area_dalam_started_at?: string | null;
  area_dalam_completed_at?: string | null;
  mode: MonitoringMode;
  batch_code: string | null;
  versi_jadwal: number;
  is_revisi: boolean;
  alasan_koreksi: string;
  catatan: string;
  source_type: MonitoringSourceType;
  monitoring_log_details?: Array<{
    status_isian: MonitoringStatusIsian;
    is_out_of_range: boolean;
    photo_url: string | null;
  }>;
}

export interface MonitoringItemSummary {
  id: string;
  sort_order: number;
  input_order?: number;
  report_order?: number;
  code: string;
  name: string;
  group_name: string;
  category: 'suhu' | 'energi';
  area_zone?: MonitoringAreaZone;
  tipe_input: MonitoringTipeInput;
  unit: string;
  min_val: number | null;
  max_val: number | null;
  margin: number;
}

export interface MonitoringLogDetailEnhanced {
  id: string;
  log_id: string;
  item_id: string;
  value: number | null;
  value_text: string | null;
  is_off: boolean;
  is_out_of_range: boolean;
  status_isian: MonitoringStatusIsian;
  manual_status?: 'NORMAL' | 'ABNORMAL' | null;
  catatan: string;
  photo_url: string | null;
  photo_path: string | null;
  monitoring_items?: MonitoringItemSummary | null;
}

export const DEFAULT_SHIFT_SCHEDULES: ShiftSchedule[] = [
  {
    shift: 1,
    label: 'Shift 1 (Pagi)',
    start_time: '07:00',
    end_time: '15:00',
    deadline_time: '15:15',
    edit_window_minutes: 15,
    versi_jadwal: 1,
    is_active: true,
    connected_modules: { ...DEFAULT_CONNECTED_MODULES },
    module_windows: createDefaultModuleWindows('07:00', '15:00'),
  },
  {
    shift: 2,
    label: 'Shift 2 (Sore)',
    start_time: '15:00',
    end_time: '23:00',
    deadline_time: '23:15',
    edit_window_minutes: 15,
    versi_jadwal: 1,
    is_active: true,
    connected_modules: { ...DEFAULT_CONNECTED_MODULES },
    module_windows: createDefaultModuleWindows('15:00', '23:00'),
  },
  {
    shift: 3,
    label: 'Shift 3 (Malam + Energi)',
    start_time: '23:00',
    end_time: '07:00',
    deadline_time: '07:15',
    edit_window_minutes: 15,
    versi_jadwal: 1,
    is_active: true,
    connected_modules: { ...DEFAULT_CONNECTED_MODULES },
    module_windows: createDefaultModuleWindows('23:00', '07:00'),
  },
];

const DEFAULT_STALE_TIME = 1000 * 60 * 5;

function pickRelation<T>(val: T | T[] | null | undefined): T | null {
  if (!val) return null;
  return Array.isArray(val) ? (val[0] ?? null) : val;
}

export function evaluateMonitoringStatus(
  item: Pick<MonitoringItem, 'category' | 'tipe_input' | 'min_val' | 'max_val' | 'margin'>,
  rawValue: string,
  isOff: boolean
): MonitoringStatusIsian {
  if (isOff) return 'OFF';
  if (item.tipe_input !== 'angka') return 'Normal';
  const trimmed = rawValue.trim();
  if (!trimmed) return 'Normal';
  const num = Number(trimmed.replace(',', '.'));
  if (!Number.isFinite(num)) return 'Normal';
  if (item.min_val === null || item.max_val === null) return 'Normal';

  const minVal = Number(item.min_val);
  const maxVal = Number(item.max_val);
  const margin = Number(item.margin) || 0;

  if (num < minVal || num > maxVal) return 'Bahaya';
  if (margin > 0 && (num < minVal + margin || num > maxVal - margin)) return 'Waspada';
  return 'Normal';
}

export function useMonitoringItems() {
  return useQuery({
    queryKey: ['monitoring_items'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('monitoring_items')
        .select(
          'id, code, name, group_name, sub_group, category, area_zone, unit, min_val, max_val, margin, sort_order, input_order, report_order, is_active, tipe_input, opsi, desimal, kumulatif, jenis_shift'
        )
        .eq('is_deleted', false)
        .order('report_order', { ascending: true })
        .order('sort_order', { ascending: true });
      if (error) throw error;
      return (data || []).map((row) => ({
        ...row,
        input_order: Number.isFinite(Number(row.input_order)) ? Number(row.input_order) : Number(row.sort_order) || 1,
        report_order: Number.isFinite(Number(row.report_order)) ? Number(row.report_order) : Number(row.sort_order) || 1,
        area_zone:
          row.area_zone === 'Area Luar' || row.area_zone === 'Area Dalam'
            ? row.area_zone
            : row.category === 'energi'
            ? 'Area Luar'
            : 'Area Dalam',
        tipe_input: (row.tipe_input || 'angka') as MonitoringTipeInput,
        opsi: row.opsi || '',
        desimal: Number.isFinite(Number(row.desimal)) ? Number(row.desimal) : 1,
        kumulatif: Boolean(row.kumulatif),
        jenis_shift: (row.jenis_shift || (row.sub_group === 'full' ? 'penuh' : 'sebagian')) as MonitoringJenisShift,
      })) as MonitoringItem[];
    },
  });
}

export function useShiftSchedules() {
  return useQuery({
    queryKey: ['shift_schedules'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('shift_schedules')
        .select(
          'shift, label, start_time, end_time, deadline_time, edit_window_minutes, versi_jadwal, is_active, connected_modules, module_windows'
        )
        .order('shift', { ascending: true });
      if (error) throw error;
      if (!data || data.length === 0) return DEFAULT_SHIFT_SCHEDULES;
      return data.map((row) => {
        const editMin = Number(row.edit_window_minutes ?? 15);
        const startT = String(row.start_time || '07:00').slice(0, 5);
        const endT = String(row.end_time || '15:00').slice(0, 5);
        const conn = normalizeConnectedModules(row.connected_modules);
        return {
          shift: Number(row.shift),
          label: row.label,
          start_time: startT,
          end_time: endT,
          deadline_time: computeDeadlineTime(endT, editMin, 0),
          edit_window_minutes: editMin,
          versi_jadwal: Number(row.versi_jadwal ?? 1),
          is_active: row.is_active !== false,
          connected_modules: conn,
          module_windows: normalizeModuleWindows(row.module_windows, startT, endT, conn, editMin),
        };
      }) as ShiftSchedule[];
    },
  });
}

export function useShiftExtendOverrides(tanggal?: string) {
  return useQuery({
    queryKey: ['shift_extend_overrides', tanggal || 'all'],
    staleTime: 1000 * 60 * 2,
    queryFn: async () => {
      let query = supabase
        .from('shift_extend_overrides')
        .select('id, tanggal, shift, extend_menit, alasan, created_by_name, created_at')
        .order('tanggal', { ascending: false })
        .order('shift', { ascending: true })
        .limit(30);
      if (tanggal) {
        query = query.eq('tanggal', tanggal);
      }
      const { data, error } = await query;
      if (error) throw error;
      return (data || []) as ShiftExtendOverride[];
    },
  });
}

export function useLatestMonitoringSnapshot() {
  return useQuery({
    queryKey: ['monitoring_snapshot'],
    staleTime: 1000 * 60 * 2,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('v_latest_monitoring_snapshot')
        .select('*')
        .order('sort_order', { ascending: true });
      if (error) throw error;
      return (data || []) as MonitoringSnapshotRow[];
    },
  });
}

export function useMonitoringLogsByDate(logDate: string) {
  return useQuery({
    queryKey: ['monitoring_logs_by_date', logDate],
    staleTime: 1000 * 60 * 2,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('monitoring_logs')
        .select(
          'id, log_date, shift, operational_date, shift_code, status, pic_suhu_id, pic_suhu_name, pic_energi_id, pic_energi_name, draft_payload, submitted_by, submitted_at, monitoring_started_at, monitoring_submitted_at, area_luar_status, area_dalam_status, area_luar_started_at, area_luar_completed_at, area_dalam_started_at, area_dalam_completed_at, mode, batch_code, versi_jadwal, is_revisi, alasan_koreksi, catatan'
        )
        .eq('log_date', logDate)
        .eq('mode', 'Normal');
      if (error) throw error;
      return (data || []) as MonitoringLogEnhanced[];
    },
  });
}

export function useMonitoringLogsEnhanced(filters: {
  filterDate?: string;
  filterShift?: number | 'all';
  filterMode?: MonitoringMode | 'all';
}) {
  return useQuery({
    queryKey: [
      'monitoring_logs',
      filters.filterDate || 'all',
      filters.filterShift ?? 'all',
      filters.filterMode || 'Normal',
    ],
    staleTime: 1000 * 60 * 2,
    queryFn: async () => {
      let query = supabase
        .from('monitoring_logs')
        .select(
          `
          id,
          log_date,
          shift,
          operational_date,
          shift_code,
          status,
          pic_suhu_id,
          pic_suhu_name,
          pic_energi_id,
          pic_energi_name,
          submitted_by,
          submitted_at,
          monitoring_started_at,
          monitoring_submitted_at,
          area_luar_status,
          area_dalam_status,
          area_luar_started_at,
          area_luar_completed_at,
          area_dalam_started_at,
          area_dalam_completed_at,
          mode,
          batch_code,
          versi_jadwal,
          is_revisi,
          alasan_koreksi,
          catatan,
          source_type,
          monitoring_log_details ( status_isian, is_out_of_range, photo_url )
        `
        )
        .order('log_date', { ascending: false })
        .order('shift', { ascending: true })
        .order('submitted_at', { ascending: false })
        .limit(120);

      if (filters.filterDate) query = query.eq('log_date', filters.filterDate);
      if (filters.filterShift && filters.filterShift !== 'all') {
        query = query.eq('shift', filters.filterShift);
      }
      if (filters.filterMode && filters.filterMode !== 'all') {
        query = query.eq('mode', filters.filterMode);
      }

      const { data, error } = await query;
      if (error) throw error;
      return (data || []).map((row) => ({
        ...row,
        source_type: inferMonitoringSourceType(row as {
          source_type?: string | null;
          batch_code?: string | null;
          alasan_koreksi?: string | null;
          catatan?: string | null;
        }),
      })) as MonitoringLogEnhanced[];
    },
  });
}

export async function fetchMonitoringLogDetails(logId: string): Promise<MonitoringLogDetailEnhanced[]> {
  const { data, error } = await supabase
    .from('monitoring_log_details')
    .select(
      `
      id,
      log_id,
      item_id,
      value,
      value_text,
      is_off,
      is_out_of_range,
      status_isian,
      manual_status,
      catatan,
      photo_url,
      photo_path,
      monitoring_items (
        id,
        sort_order,
        input_order,
        report_order,
        code,
        name,
        group_name,
        category,
        area_zone,
        tipe_input,
        unit,
        min_val,
        max_val,
        margin
      )
    `
    )
    .eq('log_id', logId);
  if (error) throw error;

  const normalized: MonitoringLogDetailEnhanced[] = (data || []).map((row) => ({
    id: String(row.id),
    log_id: String(row.log_id),
    item_id: String(row.item_id),
    value: toStrictFiniteNumber(row.value),
    value_text: (row.value_text as string | null) ?? null,
    is_off: Boolean(row.is_off),
    is_out_of_range: Boolean(row.is_out_of_range),
    status_isian: (row.status_isian || (row.is_off ? 'OFF' : row.is_out_of_range ? 'Bahaya' : 'Normal')) as MonitoringStatusIsian,
    manual_status:
      row.manual_status === 'NORMAL' || row.manual_status === 'ABNORMAL'
        ? row.manual_status
        : null,
    catatan: String(row.catatan || ''),
    photo_url: (row.photo_url as string | null) ?? null,
    photo_path: (row.photo_path as string | null) ?? null,
    monitoring_items: pickRelation(
      row.monitoring_items as MonitoringItemSummary | MonitoringItemSummary[] | null
    ),
  }));

  return normalized.sort(
    (a, b) => (a.monitoring_items?.sort_order ?? 0) - (b.monitoring_items?.sort_order ?? 0)
  );
}

export interface SubmitMonitoringBatchPayload {
  logDate: string;
  shift: number;
  mode: MonitoringMode;
  isRevisi: boolean;
  alasanKoreksi: string;
  catatan: string;
  autoCreateWo: boolean;
  monitoringStartedAt?: string | null;
  zoneScope?: MonitoringZoneScope;
  items: Array<{
    item_id: string;
    value: string | null;
    value_text: string | null;
    is_off: boolean;
    manual_status?: 'NORMAL' | 'ABNORMAL' | null;
    photo_url: string | null;
    photo_path: string | null;
    catatan: string;
  }>;
}

export interface SubmitMonitoringBatchResult {
  log_id: string;
  batch_code: string;
  mode: MonitoringMode;
  zone_scope?: MonitoringZoneScope;
  area_luar_status?: MonitoringZoneProgressStatus;
  area_dalam_status?: MonitoringZoneProgressStatus;
  bahaya_count: number;
  waspada_count: number;
  auto_wo_created: number;
  monitoring_started_at?: string | null;
  monitoring_submitted_at?: string | null;
}

export function useSubmitMonitoringBatch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: SubmitMonitoringBatchPayload) => {
      return withUploadGuard(async () => {
        const { data, error } = await supabase.rpc('rpc_submit_monitoring_batch', {
          p_log_date: payload.logDate,
          p_shift: payload.shift,
          p_mode: payload.mode,
          p_is_revisi: payload.isRevisi,
          p_alasan_koreksi: payload.alasanKoreksi,
          p_catatan: payload.catatan,
          p_auto_create_wo: payload.autoCreateWo,
          p_items: payload.items,
          p_monitoring_started_at: payload.monitoringStartedAt ?? null,
          p_zone_scope: payload.zoneScope ?? 'Semua Area',
        });
        if (error) throw error;
        return data as SubmitMonitoringBatchResult;
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['monitoring_logs'] });
      queryClient.invalidateQueries({ queryKey: ['monitoring_logs_by_date'] });
      queryClient.invalidateQueries({ queryKey: ['monitoring_snapshot'] });
      queryClient.invalidateQueries({ queryKey: ['monitoring_telemetry_history'] });
      queryClient.invalidateQueries({ queryKey: ['energy_baseline_before_date'] });
      queryClient.invalidateQueries({ queryKey: ['work_orders'] });
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useClaimMonitoringZone() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      logDate: string;
      shift: number;
      zoneScope: MonitoringZoneScope;
    }) => {
      const { data, error } = await supabase.rpc('rpc_claim_monitoring_zone', {
        p_log_date: payload.logDate,
        p_shift: payload.shift,
        p_zone_scope: payload.zoneScope,
      });
      if (error) throw error;
      return data as {
        log_id: string;
        area_luar_status: MonitoringZoneProgressStatus;
        area_dalam_status: MonitoringZoneProgressStatus;
        area_luar_started_at: string | null;
        area_dalam_started_at: string | null;
      };
    },
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: ['monitoring_logs_by_date', vars.logDate] });
      queryClient.invalidateQueries({ queryKey: ['monitoring_logs'] });
    },
  });
}

export interface WaImportItemPayload {
  item_id: string;
  value: number | null;
  value_text: string | null;
  is_off: boolean;
  status_isian: MonitoringStatusIsian;
  is_out_of_range: boolean;
  catatan: string;
}

export interface WaImportBatchPayload {
  log_date: string;
  shift: number;
  catatan: string;
  items: WaImportItemPayload[];
}

export interface WaImportResult {
  batches_saved: number;
  items_upserted: number;
  bahaya_count: number;
  waspada_count: number;
  off_count: number;
  usedFallback?: boolean;
}

/**
 * UPSERT atomik hasil parsing "Paste Laporan WA" khusus Admin & Super Admin.
 * - Jalur utama: RPC PostgreSQL `rpc_upsert_monitoring_wa_import` (SECURITY DEFINER + FOR UPDATE lock).
 * - Fallback aman: jika migrasi RPC belum dijalankan, memakai operasi tabel terautentikasi berbasis RLS.
 */
export function useImportMonitoringWa() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      batches: WaImportBatchPayload[];
      submittedBy: string;
      submittedByUserId?: string;
      callerRole?: UserRole | null;
    }): Promise<WaImportResult> => {
      if (!isAdminOrSuper(payload.callerRole)) {
        throw new Error('Akses ditolak: fitur Paste Laporan WA hanya tersedia untuk Admin dan Super Admin.');
      }

      const nonEmptyBatches = payload.batches.filter((b) => b.items.length > 0);
      if (nonEmptyBatches.length === 0) {
        throw new Error('Tidak ada baris valid yang siap disimpan.');
      }

      return withUploadGuard(async () => {
        const { data, error } = await supabase.rpc('rpc_upsert_monitoring_wa_import', {
          p_batches: nonEmptyBatches,
        });

        if (!error && data) {
          return data as WaImportResult;
        }

        // Fallback hanya bila RPC belum terpasang di Supabase (PGRST202 / 42883)
        const errCode = (error as { code?: string } | null)?.code || '';
        const errMsg = (error as { message?: string } | null)?.message || '';
        const isMissingRpc =
          errCode === 'PGRST202' ||
          errCode === '42883' ||
          errMsg.toLowerCase().includes('could not find the function') ||
          errMsg.toLowerCase().includes('rpc_upsert_monitoring_wa_import');

        if (!isMissingRpc) {
          throw error || new Error('Gagal menyimpan data laporan WA.');
        }

        let batchesSaved = 0;
        let itemsUpserted = 0;
        let bahayaCount = 0;
        let waspadaCount = 0;
        let offCount = 0;

        for (const batch of nonEmptyBatches) {
          const nowIso = new Date().toISOString();
          const batchCode = `BWA${batch.log_date.replace(/-/g, '')}-S${batch.shift}-${Math.floor(
            100 + Math.random() * 900
          )}`;

          const { data: existingLog, error: findErr } = await supabase
            .from('monitoring_logs')
            .select('id')
            .eq('log_date', batch.log_date)
            .eq('shift', batch.shift)
            .eq('mode', 'Normal')
            .maybeSingle();

          if (findErr) throw findErr;

          let logId: string;
          if (existingLog?.id) {
            const { error: updLogErr } = await supabase
              .from('monitoring_logs')
              .update({
                submitted_by: payload.submittedBy,
                submitted_by_user_id: payload.submittedByUserId || null,
                submitted_at: nowIso,
                batch_code: batchCode,
                is_revisi: true,
                alasan_koreksi: 'Pembaruan melalui Paste Laporan WA',
                catatan: batch.catatan,
                source_type: 'Data Grup WA',
              })
              .eq('id', existingLog.id);
            if (updLogErr) throw updLogErr;
            logId = String(existingLog.id);
          } else {
            const { data: insertedLog, error: insLogErr } = await supabase
              .from('monitoring_logs')
              .insert({
                log_date: batch.log_date,
                shift: batch.shift,
                submitted_by: payload.submittedBy,
                submitted_by_user_id: payload.submittedByUserId || null,
                submitted_at: nowIso,
                mode: 'Normal',
                batch_code: batchCode,
                versi_jadwal: 1,
                is_revisi: false,
                alasan_koreksi: '',
                catatan: batch.catatan,
                source_type: 'Data Grup WA',
              })
              .select('id')
              .single();
            if (insLogErr || !insertedLog?.id) throw insLogErr || new Error('Gagal membuat header batch.');
            logId = String(insertedLog.id);
          }

          batchesSaved += 1;

          const { data: existingDetails, error: detFetchErr } = await supabase
            .from('monitoring_log_details')
            .select('id, item_id')
            .eq('log_id', logId);
          if (detFetchErr) throw detFetchErr;

          const existingMap = new Map<string, string>();
          for (const d of existingDetails || []) {
            existingMap.set(String(d.item_id), String(d.id));
          }

          const toInsert: Array<Record<string, unknown>> = [];
          for (const it of batch.items) {
            const safeStatus: MonitoringStatusIsian = it.is_off
              ? 'OFF'
              : it.status_isian === 'Bahaya' ||
                it.status_isian === 'Waspada' ||
                it.status_isian === 'Normal'
              ? it.status_isian
              : 'Normal';
            const safeOut = it.is_off ? false : Boolean(it.is_out_of_range || safeStatus === 'Bahaya');

            const existingDetailId = existingMap.get(it.item_id);
            if (existingDetailId) {
              const { error: updDetErr } = await supabase
                .from('monitoring_log_details')
                .update({
                  value: it.is_off ? null : it.value,
                  value_text: it.is_off ? null : it.value_text,
                  is_off: it.is_off,
                  is_out_of_range: safeOut,
                  status_isian: safeStatus,
                  catatan: it.catatan,
                })
                .eq('id', existingDetailId);
              if (updDetErr) throw updDetErr;
            } else {
              toInsert.push({
                log_id: logId,
                item_id: it.item_id,
                value: it.is_off ? null : it.value,
                value_text: it.is_off ? null : it.value_text,
                is_off: it.is_off,
                photo_url: null,
                photo_path: null,
                is_out_of_range: safeOut,
                status_isian: safeStatus,
                catatan: it.catatan,
              });
            }

            itemsUpserted += 1;
            if (safeStatus === 'Bahaya') bahayaCount += 1;
            else if (safeStatus === 'Waspada') waspadaCount += 1;
            else if (safeStatus === 'OFF') offCount += 1;
          }

          if (toInsert.length > 0) {
            const { error: insDetErr } = await supabase
              .from('monitoring_log_details')
              .insert(toInsert);
            if (insDetErr) throw insDetErr;
          }
        }

        return {
          batches_saved: batchesSaved,
          items_upserted: itemsUpserted,
          bahaya_count: bahayaCount,
          waspada_count: waspadaCount,
          off_count: offCount,
          usedFallback: true,
        };
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['monitoring_logs'] });
      queryClient.invalidateQueries({ queryKey: ['monitoring_logs_by_date'] });
      queryClient.invalidateQueries({ queryKey: ['monitoring_snapshot'] });
      queryClient.invalidateQueries({ queryKey: ['monitoring_telemetry_history'] });
      queryClient.invalidateQueries({ queryKey: ['energy_baseline_before_date'] });
      queryClient.invalidateQueries({ queryKey: ['monitoring_items'] });
    },
  });
}

export function useSaveShiftSchedule() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (sc: ShiftSchedule & { updated_by?: string }) => {
      const editMin = Math.max(0, Math.min(240, Number(sc.edit_window_minutes) || 15));
      const startT = String(sc.start_time || '07:00').slice(0, 5);
      const endT = String(sc.end_time || '15:00').slice(0, 5);
      const autoDeadline = computeDeadlineTime(endT, editMin, 0);
      const moduleWindows = normalizeModuleWindows(
        sc.module_windows,
        startT,
        endT,
        sc.connected_modules || DEFAULT_CONNECTED_MODULES
      );
      const { error } = await supabase.from('shift_schedules').upsert(
        {
          shift: sc.shift,
          label: sc.label.trim(),
          start_time: startT,
          end_time: endT,
          deadline_time: autoDeadline,
          edit_window_minutes: editMin,
          versi_jadwal: Math.max(1, Number(sc.versi_jadwal) || 1),
          is_active: sc.is_active !== false,
          connected_modules: {
            wo: moduleWindows.wo.enabled,
            activity: moduleWindows.activity.enabled,
            pm: moduleWindows.pm.enabled,
            suhu: moduleWindows.suhu.enabled,
          },
          module_windows: moduleWindows,
          updated_by: sc.updated_by || null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'shift' }
      );
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['shift_schedules'] });
    },
  });
}

export function useSaveConnectedShiftModules() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      shifts: Array<{
        shift: number;
        start_time: string;
        end_time: string;
        module_windows: ModuleWindowsMap;
      }>;
      updated_by?: string;
    }) => {
      for (const s of payload.shifts) {
        const suhuExt = Math.max(
          0,
          Math.min(240, Math.round(Number(s.module_windows.suhu.extend_minutes ?? 15) || 0))
        );
        const autoDeadline = computeDeadlineTime(s.end_time, suhuExt, 0);
        const { error } = await supabase
          .from('shift_schedules')
          .update({
            edit_window_minutes: suhuExt,
            deadline_time: autoDeadline,
            connected_modules: {
              wo: s.module_windows.wo.enabled,
              activity: s.module_windows.activity.enabled,
              pm: s.module_windows.pm.enabled,
              suhu: s.module_windows.suhu.enabled,
            },
            module_windows: s.module_windows,
            updated_by: payload.updated_by || null,
            updated_at: new Date().toISOString(),
          })
          .eq('shift', s.shift);
        if (error) throw error;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['shift_schedules'] });
    },
  });
}

export function useSaveExtendOverride() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      tanggal: string;
      shift: number;
      extend_menit: number;
      alasan: string;
      created_by?: string;
      created_by_name: string;
    }) => {
      const { error } = await supabase.from('shift_extend_overrides').upsert(
        {
          tanggal: payload.tanggal,
          shift: payload.shift,
          extend_menit: Math.max(0, Math.min(240, Math.round(payload.extend_menit))),
          alasan: payload.alasan.trim(),
          created_by: payload.created_by || null,
          created_by_name: payload.created_by_name,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'tanggal,shift' }
      );
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['shift_extend_overrides'] });
    },
  });
}

export function useSaveMonitoringItem() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      item: MonitoringItem;
      newCode?: string;
      callerRole?: UserRole | null;
      editorUserId?: string | null;
      editorUsername?: string | null;
    }) => {
      const { item, newCode, callerRole, editorUserId, editorUsername } = payload;
      if (!isAdminOrSuper(callerRole)) {
        throw new Error('Akses ditolak: hanya Super Admin dan Admin yang dapat mengubah Master Titik.');
      }

      const trimmedName = item.name.trim();
      const trimmedGroup = item.group_name.trim();
      if (trimmedName.length < 2) {
        throw new Error('Nama Titik / Mesin wajib diisi minimal 2 karakter.');
      }
      if (trimmedGroup.length < 2) {
        throw new Error('Grup / Area wajib diisi minimal 2 karakter.');
      }

      const targetCode = newCode && newCode.trim() ? newCode.trim().toUpperCase() : item.code;

      const { data, error } = await supabase.rpc('rpc_admin_update_monitoring_item', {
        p_item_id: item.id,
        p_name: trimmedName,
        p_group_name: trimmedGroup,
        p_category: item.category,
        p_unit: item.unit.trim(),
        p_min_val: item.min_val,
        p_max_val: item.max_val,
        p_margin: Number(item.margin) || 0,
        p_is_active: item.is_active,
        p_code: targetCode !== item.code ? targetCode : null,
        p_area_zone: item.area_zone,
        p_jenis_shift: item.jenis_shift,
        p_report_order: item.report_order,
        p_input_order: item.input_order,
      });

      if (!error) return data;

      const errCode = (error as { code?: string } | null)?.code || '';
      const errMsg = (error as { message?: string } | null)?.message || '';
      const isMissingRpc =
        errCode === 'PGRST202' ||
        errCode === '42883' ||
        errMsg.toLowerCase().includes('could not find the function') ||
        errMsg.toLowerCase().includes('rpc_admin_update_monitoring_item');

      if (!isMissingRpc) throw error;

      const updateFields: Record<string, unknown> = {
        name: trimmedName,
        group_name: trimmedGroup,
        category: item.category,
        area_zone: item.area_zone,
        jenis_shift: item.jenis_shift,
        report_order: item.report_order,
        sort_order: item.report_order,
        input_order: item.input_order,
        unit: item.unit.trim(),
        min_val: item.min_val,
        max_val: item.max_val,
        margin: Number(item.margin) || 0,
        desimal: item.desimal,
        kumulatif: item.kumulatif,
        is_active: item.is_active,
        updated_at: new Date().toISOString(),
      };
      if (targetCode !== item.code && callerRole === 'super_admin') {
        updateFields.code = targetCode;
      }

      const { error: updErr } = await supabase
        .from('monitoring_items')
        .update(updateFields)
        .eq('id', item.id);
      if (updErr) throw updErr;

      await supabase.from('audit_logs').insert({
        user_id: editorUserId || null,
        username: editorUsername || 'admin',
        aksi: 'UPDATE_MONITORING_ITEM',
        modul: 'monitoring_suhu',
        table_name: 'monitoring_items',
        record_id: item.id,
        detail: `Update Master Titik ${trimmedName} [${targetCode}] (${trimmedGroup} · ${item.category})`,
        new_data: updateFields,
      });

      return updateFields;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['monitoring_items'] });
      queryClient.invalidateQueries({ queryKey: ['monitoring_snapshot'] });
      queryClient.invalidateQueries({ queryKey: ['monitoring_telemetry_history'] });
      queryClient.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

export function useReorderMonitoringItems() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (orderedIds: string[]) => {
      const { error } = await supabase.rpc('rpc_reorder_monitoring_items', {
        p_ordered_ids: orderedIds,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['monitoring_items'] });
      queryClient.invalidateQueries({ queryKey: ['monitoring_snapshot'] });
    },
  });
}

export function useReorderMonitoringItemsScoped() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      scope: 'all' | 'suhu' | 'sebagian' | 'penuh';
      orderedIds: string[];
    }) => {
      const { error } = await supabase.rpc('rpc_reorder_monitoring_items_scoped', {
        p_scope: payload.scope,
        p_ordered_ids: payload.orderedIds,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['monitoring_items'] });
      queryClient.invalidateQueries({ queryKey: ['monitoring_snapshot'] });
    },
  });
}

export interface MonitoringReportGroup {
  id?: string;
  name: string;
  order_shift_1: number;
  order_shift_2: number;
  order_shift_3: number;
  is_active: boolean;
}

export function useMonitoringReportGroups() {
  return useQuery({
    queryKey: ['monitoring_report_groups'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async (): Promise<MonitoringReportGroup[]> => {
      const { data, error } = await supabase
        .from('monitoring_report_groups')
        .select('id, name, order_shift_1, order_shift_2, order_shift_3, is_active')
        .order('order_shift_1', { ascending: true })
        .order('name', { ascending: true });
      if (error) throw error;
      return (data || []) as MonitoringReportGroup[];
    },
  });
}

export function useSaveMonitoringReportGroups() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      groups: MonitoringReportGroup[];
      callerRole?: UserRole | null;
    }) => {
      if (!isAdminOrSuper(payload.callerRole)) {
        throw new Error('Akses ditolak: hanya Super Admin dan Admin yang dapat mengatur Master Grup Laporan.');
      }
      const { data, error } = await supabase.rpc('rpc_save_monitoring_report_groups', {
        p_groups: payload.groups,
      });
      if (error) throw error;
      return data as { saved_count: number };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['monitoring_report_groups'] });
      queryClient.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

export function useCreateMonitoringItem() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      code: string;
      name: string;
      group_name: string;
      category: 'suhu' | 'energi';
      unit: string;
      min_val: number | null;
      max_val: number | null;
      margin: number;
      tipe_input?: MonitoringTipeInput;
      opsi?: string;
      desimal?: number;
      kumulatif?: boolean;
      jenis_shift?: MonitoringJenisShift;
      is_active?: boolean;
      area_zone?: MonitoringAreaZone;
      callerRole?: UserRole | null;
    }) => {
      if (!isAdminOrSuper(payload.callerRole)) {
        throw new Error('Akses ditolak: hanya Super Admin dan Admin yang dapat menambah Master Titik.');
      }

      const { data, error } = await supabase.rpc('rpc_admin_create_monitoring_item', {
        p_code: payload.code.trim().toUpperCase(),
        p_name: payload.name.trim(),
        p_group_name: payload.group_name.trim(),
        p_category: payload.category,
        p_unit: payload.unit.trim(),
        p_min_val: payload.min_val,
        p_max_val: payload.max_val,
        p_margin: Number(payload.margin) || 0,
        p_tipe_input: payload.tipe_input || 'angka',
        p_opsi: (payload.opsi || '').trim(),
        p_desimal: Number.isFinite(Number(payload.desimal)) ? Number(payload.desimal) : 1,
        p_kumulatif: Boolean(payload.kumulatif),
        p_jenis_shift: payload.jenis_shift || 'sebagian',
        p_is_active: payload.is_active !== false,
        p_area_zone:
          payload.area_zone ||
          (payload.category === 'energi' ? 'Area Luar' : 'Area Dalam'),
      });
      if (error) throw error;
      return data as MonitoringItem;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['monitoring_items'] });
      queryClient.invalidateQueries({ queryKey: ['monitoring_snapshot'] });
      queryClient.invalidateQueries({ queryKey: ['monitoring_telemetry_history'] });
      queryClient.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

export interface MonitoringItemHistoryCheck {
  item_id: string;
  code: string;
  name: string;
  group_name: string;
  area_zone: MonitoringAreaZone;
  history_count: number;
}

export async function checkMonitoringItemHistory(
  itemId: string
): Promise<MonitoringItemHistoryCheck> {
  const { data, error } = await supabase.rpc('rpc_check_monitoring_item_history', {
    p_item_id: itemId,
  });
  if (error) throw error;
  return data as MonitoringItemHistoryCheck;
}

export function useDeleteMonitoringItem() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      itemId: string;
      mode: 'hard_delete' | 'archive';
      callerRole?: UserRole | null;
    }) => {
      if (!isAdminOrSuper(payload.callerRole)) {
        throw new Error('Akses ditolak: hanya Super Admin dan Admin yang dapat menghapus titik.');
      }
      const { data, error } = await supabase.rpc('rpc_delete_monitoring_item', {
        p_item_id: payload.itemId,
        p_mode: payload.mode,
      });
      if (error) throw error;
      return data as {
        action: 'hard_delete' | 'archive';
        item_id: string;
        item_name: string;
        item_code: string;
        history_count: number;
      };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['monitoring_items'] });
      queryClient.invalidateQueries({ queryKey: ['monitoring_snapshot'] });
      queryClient.invalidateQueries({ queryKey: ['monitoring_logs'] });
      queryClient.invalidateQueries({ queryKey: ['monitoring_telemetry_history'] });
      queryClient.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

export function useMergeAndDeleteMonitoringItem() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      sourceItemId: string;
      targetItemId: string;
      callerRole?: UserRole | null;
    }) => {
      if (!isAdminOrSuper(payload.callerRole)) {
        throw new Error('Akses ditolak: hanya Super Admin dan Admin yang dapat menggabungkan riwayat titik.');
      }
      const { data, error } = await supabase.rpc('rpc_merge_and_delete_monitoring_item', {
        p_source_item_id: payload.sourceItemId,
        p_target_item_id: payload.targetItemId,
      });
      if (error) throw error;
      return data as {
        action: 'merge_and_delete';
        source_id: string;
        source_name: string;
        target_id: string;
        target_name: string;
        total_source_history: number;
        moved_count: number;
        skipped_duplicate_count: number;
      };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['monitoring_items'] });
      queryClient.invalidateQueries({ queryKey: ['monitoring_snapshot'] });
      queryClient.invalidateQueries({ queryKey: ['monitoring_logs'] });
      queryClient.invalidateQueries({ queryKey: ['monitoring_logs_by_date'] });
      queryClient.invalidateQueries({ queryKey: ['monitoring_telemetry_history'] });
      queryClient.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

function normalizeWaContactsList(raw: unknown): MonitoringWaContact[] {
  if (!Array.isArray(raw)) return DEFAULT_WA_ESCALATION_CONTACTS;
  const seen = new Set<string>();
  const out: MonitoringWaContact[] = [];
  raw.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') return;
    const obj = entry as Record<string, unknown>;
    const normPhone = normalizeWaPhoneNumber(String(obj.no_wa || ''));
    if (!normPhone || seen.has(normPhone)) return;
    seen.add(normPhone);
    out.push({
      id: String(obj.id || `wa-pic-${idx + 1}`),
      nama: String(obj.nama || `PIC ${normPhone}`).trim(),
      no_wa: normPhone,
      is_active: obj.is_active !== false,
    });
  });
  return out;
}

export function useMonitoringWaSettings() {
  return useQuery({
    queryKey: ['monitoring_wa_settings'],
    staleTime: DEFAULT_STALE_TIME,
    queryFn: async (): Promise<MonitoringWaSettings> => {
      const { data, error } = await supabase
        .from('monitoring_wa_settings')
        .select('setting_key, escalation_message, escalation_contacts, updated_by_name, updated_at')
        .eq('setting_key', 'default')
        .maybeSingle();

      if (error) throw error;
      if (!data) {
        return {
          setting_key: 'default',
          escalation_message: DEFAULT_ESCALATION_MESSAGE,
          escalation_contacts: DEFAULT_WA_ESCALATION_CONTACTS,
        };
      }

      return {
        setting_key: String(data.setting_key || 'default'),
        escalation_message: String(data.escalation_message || DEFAULT_ESCALATION_MESSAGE).trim() || DEFAULT_ESCALATION_MESSAGE,
        escalation_contacts: normalizeWaContactsList(data.escalation_contacts),
        updated_by_name: data.updated_by_name || '',
        updated_at: data.updated_at || undefined,
      };
    },
  });
}

export function useSaveMonitoringWaSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      escalation_message: string;
      escalation_contacts: MonitoringWaContact[];
      callerRole?: UserRole | null;
    }) => {
      if (!isAdminOrSuper(payload.callerRole)) {
        throw new Error('Akses ditolak: hanya Super Admin dan Admin yang dapat mengubah Pengaturan Notifikasi WA.');
      }

      const { data, error } = await supabase.rpc('rpc_save_monitoring_wa_settings', {
        p_escalation_message: payload.escalation_message.trim() || DEFAULT_ESCALATION_MESSAGE,
        p_escalation_contacts: payload.escalation_contacts,
      });
      if (error) throw error;
      return data as MonitoringWaSettings;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['monitoring_wa_settings'] });
      queryClient.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

export function useDeleteMonitoringLog() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (logId: string) => {
      const { error } = await supabase.from('monitoring_logs').delete().eq('id', logId);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['monitoring_logs'] });
      queryClient.invalidateQueries({ queryKey: ['monitoring_logs_by_date'] });
      queryClient.invalidateQueries({ queryKey: ['monitoring_snapshot'] });
      queryClient.invalidateQueries({ queryKey: ['monitoring_telemetry_history'] });
      queryClient.invalidateQueries({ queryKey: ['energy_baseline_before_date'] });
    },
  });
}

export function useCreateWoFromMonitoringAlarm() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (logDetailId: string) => {
      const { data, error } = await supabase.rpc('rpc_create_wo_from_monitoring_alarm', {
        p_log_detail_id: logDetailId,
      });
      if (error) throw error;
      return data as { created: boolean; wo_number: string; message: string };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['work_orders'] });
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export type EnergySubCategory = 'listrik' | 'air' | 'gas';

/**
 * Mengelompokkan item kategori `energi` ke sub-kategori operasional pabrik:
 * Listrik (kWh / PLN / LVMDP), Air (WM / RO / Tanki / WWTP), atau Gas (FM Gas / Boiler / PSI).
 */
export function classifyEnergySubCategory(
  item: Pick<MonitoringItem, 'code' | 'name' | 'group_name' | 'unit'>
): EnergySubCategory {
  const code = (item.code || '').toLowerCase();
  const name = (item.name || '').toLowerCase();
  const group = (item.group_name || '').toLowerCase();
  const unit = (item.unit || '').toLowerCase();
  const hay = `${code} ${name} ${group}`;

  // Listrik (kWh, kW, kVArh, PLN, LVMDP, Panel)
  if (
    unit.includes('kwh') ||
    unit.includes('kw') ||
    unit.includes('var') ||
    hay.includes('kwh') ||
    hay.includes('pln') ||
    hay.includes('lvmdp') ||
    hay.includes('listrik') ||
    hay.includes('kvarh')
  ) {
    return 'listrik';
  }

  // Gas (FM Gas, Pressure Gas, Boiler Gas, PSI, LPG) — kecualikan WM WWTP (water meter)
  if (
    !code.startsWith('wm_') &&
    !name.includes('wwtp') &&
    (unit.includes('psi') ||
      unit.includes('bar') ||
      code.includes('gas') ||
      name.includes('gas') ||
      name.includes('boiler') ||
      group.includes('gas'))
  ) {
    return 'gas';
  }

  // Default sisanya untuk energi utilitas adalah Air (WM Air, Tanki, GT, RO, WWTP, Sumur)
  return 'air';
}

export interface TelemetryHistoryPoint {
  detail_id: string;
  log_id: string;
  item_id: string;
  log_date: string;
  shift: number;
  submitted_by: string;
  submitted_at: string;
  source_type: MonitoringSourceType;
  value: number | null;
  value_text: string | null;
  is_off: boolean;
  is_out_of_range: boolean;
  status_isian: MonitoringStatusIsian;
  manual_status?: 'NORMAL' | 'ABNORMAL' | null;
  catatan: string;
  photo_url: string | null;
  item_code: string;
  item_name: string;
  group_name: string;
  category: 'suhu' | 'energi';
  unit: string;
  min_val: number | null;
  max_val: number | null;
  margin: number;
  kumulatif: boolean;
  sort_order: number;
}

interface RawTelemetryDetailRow {
  id: string;
  log_id: string;
  item_id: string;
  value: number | null;
  value_text: string | null;
  is_off: boolean;
  is_out_of_range: boolean;
  status_isian: string | null;
  catatan: string | null;
  photo_url: string | null;
  monitoring_logs:
    | {
        id: string;
        log_date: string;
        shift: number;
        submitted_by: string;
        submitted_at: string;
        mode: string;
        batch_code?: string | null;
        source_type?: string | null;
      }
    | Array<{
        id: string;
        log_date: string;
        shift: number;
        submitted_by: string;
        submitted_at: string;
        mode: string;
        batch_code?: string | null;
        source_type?: string | null;
      }>
    | null;
  monitoring_items:
    | {
        code: string;
        name: string;
        group_name: string;
        category: 'suhu' | 'energi';
        unit: string;
        min_val: number | null;
        max_val: number | null;
        margin: number;
        kumulatif: boolean;
        sort_order?: number | null;
      }
    | Array<{
        code: string;
        name: string;
        group_name: string;
        category: 'suhu' | 'energi';
        unit: string;
        min_val: number | null;
        max_val: number | null;
        margin: number;
        kumulatif: boolean;
        sort_order?: number | null;
      }>
    | null;
}

/**
 * Mengambil histori telemetri `monitoring_log_details` dalam rentang tanggal terukur
 * untuk visualisasi kurva interaktif Suhu & Energi di Dashboard Utama.
 */
export function useMonitoringTelemetryHistory(params: {
  startDate: string;
  endDate: string;
  category: 'suhu' | 'energi';
  itemId?: string | null;
  shiftFilter?: number | null;
  enabled?: boolean;
}) {
  return useQuery({
    queryKey: [
      'monitoring_telemetry_history',
      params.startDate,
      params.endDate,
      params.category,
      params.itemId || 'all',
      params.shiftFilter ?? 'all',
    ],
    enabled: params.enabled !== false,
    staleTime: 1000 * 60 * 2,
    queryFn: async (): Promise<TelemetryHistoryPoint[]> => {
      const PAGE_SIZE = 1000;
      const maxTotal = params.shiftFilter ? 15000 : 3000;
      const allRaw: RawTelemetryDetailRow[] = [];

      for (let offset = 0; offset < maxTotal; offset += PAGE_SIZE) {
        const to = Math.min(offset + PAGE_SIZE - 1, maxTotal - 1);
        let query = supabase
          .from('monitoring_log_details')
          .select(
            `
            id,
            log_id,
            item_id,
            value,
            value_text,
            is_off,
            is_out_of_range,
            status_isian,
            catatan,
            photo_url,
            monitoring_logs!inner (
              id,
              log_date,
              shift,
              submitted_by,
              submitted_at,
              mode,
              batch_code,
              source_type
            ),
            monitoring_items!inner (
              code,
              name,
              group_name,
              category,
              unit,
              min_val,
              max_val,
              margin,
              kumulatif,
              sort_order
            )
          `
          )
          .eq('monitoring_logs.mode', 'Normal')
          .eq('monitoring_items.category', params.category)
          .gte('monitoring_logs.log_date', params.startDate)
          .lte('monitoring_logs.log_date', params.endDate)
          .order('id', { ascending: true })
          .range(offset, to);

        if (params.itemId) {
          query = query.eq('item_id', params.itemId);
        }
        if (params.shiftFilter) {
          query = query.eq('monitoring_logs.shift', params.shiftFilter);
        }

        const { data, error } = await query;
        if (error) throw error;
        const chunk = (data || []) as unknown as RawTelemetryDetailRow[];
        allRaw.push(...chunk);
        if (chunk.length < PAGE_SIZE) break;
      }

      const rows: TelemetryHistoryPoint[] = [];
      for (const raw of allRaw) {
        const log = pickRelation(raw.monitoring_logs);
        const item = pickRelation(raw.monitoring_items);
        if (!log || !item) continue;
        rows.push({
          detail_id: String(raw.id),
          log_id: String(raw.log_id),
          item_id: String(raw.item_id),
          log_date: String(log.log_date),
          shift: Number(log.shift),
          submitted_by: String(log.submitted_by || '-'),
          submitted_at: String(log.submitted_at || ''),
          source_type: inferMonitoringSourceType(log),
          value: toStrictFiniteNumber(raw.value),
          value_text: raw.value_text ?? null,
          is_off: Boolean(raw.is_off),
          is_out_of_range: Boolean(raw.is_out_of_range),
          status_isian: (raw.status_isian ||
            (raw.is_off ? 'OFF' : raw.is_out_of_range ? 'Bahaya' : 'Normal')) as MonitoringStatusIsian,
          catatan: String(raw.catatan || ''),
          photo_url: raw.photo_url ?? null,
          item_code: String(item.code || ''),
          item_name: String(item.name || ''),
          group_name: String(item.group_name || ''),
          category: item.category,
          unit: String(item.unit || ''),
          min_val: item.min_val !== null && item.min_val !== undefined ? Number(item.min_val) : null,
          max_val: item.max_val !== null && item.max_val !== undefined ? Number(item.max_val) : null,
          margin: Number(item.margin || 0),
          kumulatif: Boolean(item.kumulatif),
          sort_order: Number(item.sort_order ?? 999),
        });
      }

      return rows.sort((a, b) => {
        if (a.log_date !== b.log_date) return a.log_date.localeCompare(b.log_date);
        if (a.shift !== b.shift) return a.shift - b.shift;
        if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order;
        return a.submitted_at.localeCompare(b.submitted_at);
      });
    },
  });
}

/**
 * Mengambil angka Stand Meter Shift 3 valid (> 0, bukan OFF/Rusak) terbaru per titik sebelum `beforeDate`
 * sebagai fallback `T_baseline` (Last Known Good Value) bila tanggal `startDate - 1` kosong atau bernilai 0.
 */
export function useEnergyBaselineBeforeDate(beforeDate: string, enabled = true) {
  return useQuery({
    queryKey: ['energy_baseline_before_date', beforeDate],
    enabled: enabled && Boolean(beforeDate),
    staleTime: 1000 * 60 * 5,
    queryFn: async (): Promise<Record<string, number>> => {
      const { data: logs, error: logErr } = await supabase
        .from('monitoring_logs')
        .select('id, log_date, submitted_at')
        .eq('mode', 'Normal')
        .eq('shift', 3)
        .lt('log_date', beforeDate)
        .order('log_date', { ascending: false })
        .order('submitted_at', { ascending: false })
        .limit(45);

      if (logErr || !logs || logs.length === 0) return {};

      const logRank = new Map<string, number>();
      const logIds: string[] = [];
      logs.forEach((l, idx) => {
        const lid = String(l.id);
        logRank.set(lid, idx);
        logIds.push(lid);
      });

      const PAGE_SIZE = 1000;
      const allDetails: Array<{
        log_id: string;
        value: unknown;
        value_text: unknown;
        is_off: unknown;
        status_isian: unknown;
        monitoring_items: { code: string; category: string } | { code: string; category: string }[] | null;
      }> = [];

      for (let offset = 0; offset < 4000; offset += PAGE_SIZE) {
        const { data: details, error: detErr } = await supabase
          .from('monitoring_log_details')
          .select('id, log_id, value, value_text, is_off, status_isian, monitoring_items!inner ( code, category )')
          .in('log_id', logIds)
          .eq('monitoring_items.category', 'energi')
          .order('id', { ascending: true })
          .range(offset, offset + PAGE_SIZE - 1);

        if (detErr) return {};
        const chunk = (details || []) as typeof allDetails;
        allDetails.push(...chunk);
        if (chunk.length < PAGE_SIZE) break;
      }

      const sortedDetails = [...allDetails].sort((a, b) => {
        const ra = logRank.get(String(a.log_id)) ?? 999;
        const rb = logRank.get(String(b.log_id)) ?? 999;
        return ra - rb;
      });

      const out: Record<string, number> = {};
      for (const row of sortedDetails) {
        if (row.is_off || row.status_isian === 'OFF') continue;
        if (row.status_isian === 'Bahaya' && row.value_text && /rusak/i.test(String(row.value_text))) {
          continue;
        }
        const mi = pickRelation(row.monitoring_items);
        const code = mi?.code ? String(mi.code).trim() : '';
        if (!code || ENERGY_SUPPORT_NON_CUMULATIVE_CODES.has(code) || out[code] !== undefined) {
          continue;
        }
        // Guard ketat: abaikan 0 atau negatif sebagai baseline kumulatif (mencegah delta = Stand - 0)
        const num = toStrictFiniteNumber(row.value);
        if (num !== null && num > 0) {
          out[code] = num;
        }
      }
      return out;
    },
  });
}

export type EditMonitoringStatusChoice = 'Normal' | 'Waspada' | 'Bahaya' | 'OFF' | 'Rusak';

export interface MonitoringConflictCheckResult {
  exists: boolean;
  detailId?: string;
  value?: number | null;
  valueText?: string | null;
  status?: MonitoringStatusIsian;
}

/**
 * Mengecek apakah kombinasi (Titik + Tanggal + Shift) tujuan sudah memiliki catatan di database.
 */
export async function checkMonitoringDetailConflict(params: {
  logDate: string;
  shift: number;
  itemId: string;
  excludeDetailId?: string;
}): Promise<MonitoringConflictCheckResult> {
  const { data: logs, error: logErr } = await supabase
    .from('monitoring_logs')
    .select('id')
    .eq('log_date', params.logDate)
    .eq('shift', params.shift)
    .eq('mode', 'Normal')
    .limit(1);

  if (logErr || !logs || logs.length === 0) {
    return { exists: false };
  }

  let detQuery = supabase
    .from('monitoring_log_details')
    .select('id, value, value_text, status_isian, is_off')
    .eq('log_id', logs[0].id)
    .eq('item_id', params.itemId)
    .limit(1);

  if (params.excludeDetailId) {
    detQuery = detQuery.neq('id', params.excludeDetailId);
  }

  const { data: details, error: detErr } = await detQuery;
  if (detErr || !details || details.length === 0) {
    return { exists: false };
  }

  const d = details[0];
  return {
    exists: true,
    detailId: String(d.id),
    value: toStrictFiniteNumber(d.value),
    valueText: (d.value_text as string | null) ?? null,
    status: (d.status_isian || (d.is_off ? 'OFF' : 'Normal')) as MonitoringStatusIsian,
  };
}

export interface EditMonitoringDetailPayload {
  detailId: string;
  logId: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  unit: string;
  logDate: string;
  shift: number;
  targetLogDate?: string;
  targetShift?: number;
  targetItemId?: string;
  targetItemCode?: string;
  targetItemName?: string;
  overwriteConflict?: boolean;
  value: number | null;
  valueText: string | null;
  statusChoice: EditMonitoringStatusChoice;
  catatan: string;
  alasanKoreksi: string;
  oldValue: number | null;
  oldValueText: string | null;
  oldStatus: MonitoringStatusIsian;
  oldCatatan: string;
  callerRole?: UserRole | null;
  editorUserId?: string | null;
  editorUsername?: string | null;
  editorFullName?: string | null;
}

export interface EditMonitoringDetailResult {
  conflict?: boolean;
  conflict_detail_id?: string;
  existing_value?: number | null;
  existing_value_text?: string | null;
  existing_status?: string | null;
  dest_log_date?: string;
  dest_shift?: number;
  dest_item_name?: string;
  detail_id: string;
  log_id: string;
  item_id?: string;
  log_date?: string;
  shift?: number;
  value: number | null;
  value_text: string | null;
  is_off: boolean;
  status_isian: MonitoringStatusIsian;
  manual_status?: 'NORMAL' | 'ABNORMAL' | null;
  catatan: string;
}

/**
 * Edit lengkap hasil History Monitoring (Tanggal, Shift, Titik, Nilai, Status, Catatan)
 * khusus Super Admin & Admin, disertai deteksi konflik & jejak Audit Log.
 */
export function useEditMonitoringDetail() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: EditMonitoringDetailPayload): Promise<EditMonitoringDetailResult> => {
      if (!isAdminOrSuper(payload.callerRole)) {
        throw new Error('Akses ditolak: hanya Super Admin dan Admin yang dapat mengedit riwayat monitoring.');
      }

      const alasan = payload.alasanKoreksi.trim();
      if (alasan.length < 3) {
        throw new Error('Alasan koreksi (catatan edit) wajib diisi minimal 3 karakter.');
      }

      const destDate = payload.targetLogDate || payload.logDate;
      const destShift = payload.targetShift || payload.shift;
      const destItemId = payload.targetItemId || payload.itemId;
      const destItemCode = payload.targetItemCode || payload.itemCode;
      const destItemName = payload.targetItemName || payload.itemName;

      const numericVal =
        payload.statusChoice === 'OFF' || payload.statusChoice === 'Rusak'
          ? null
          : toStrictFiniteNumber(payload.value);

      const { data, error } = await supabase.rpc('rpc_admin_edit_monitoring_detail', {
        p_detail_id: payload.detailId,
        p_value: numericVal,
        p_value_text: payload.valueText,
        p_status_choice: payload.statusChoice,
        p_catatan: payload.catatan.trim(),
        p_alasan_koreksi: alasan,
        p_target_log_date: destDate,
        p_target_shift: destShift,
        p_target_item_id: destItemId,
        p_overwrite_conflict: Boolean(payload.overwriteConflict),
      });

      if (!error && data) {
        return data as EditMonitoringDetailResult;
      }

      const errCode = (error as { code?: string } | null)?.code || '';
      const errMsg = (error as { message?: string } | null)?.message || '';
      const isMissingRpc =
        errCode === 'PGRST202' ||
        errCode === '42883' ||
        errMsg.toLowerCase().includes('could not find the function') ||
        errMsg.toLowerCase().includes('rpc_admin_edit_monitoring_detail');

      if (!isMissingRpc) {
        throw error || new Error('Gagal menyimpan perubahan hasil monitoring.');
      }

      // Fallback langsung via RLS INSERT/UPDATE/DELETE jika RPC migrasi belum dijalankan
      let destLogId = payload.logId;
      const editorName = payload.editorFullName || payload.editorUsername || 'Admin';

      if (destDate !== payload.logDate || destShift !== payload.shift) {
        const { data: existingLog } = await supabase
          .from('monitoring_logs')
          .select('id')
          .eq('log_date', destDate)
          .eq('shift', destShift)
          .eq('mode', 'Normal')
          .maybeSingle();

        if (existingLog?.id) {
          destLogId = String(existingLog.id);
        } else {
          const { data: createdLog, error: insLogErr } = await supabase
            .from('monitoring_logs')
            .insert({
              log_date: destDate,
              shift: destShift,
              submitted_by: editorName,
              submitted_by_user_id: payload.editorUserId || null,
              submitted_at: new Date().toISOString(),
              mode: 'Normal',
              batch_code: `B${destDate.replace(/-/g, '')}-S${destShift}-ED`,
              versi_jadwal: 1,
              is_revisi: true,
              alasan_koreksi: `[Edit ${destItemName}] ${editorName}: ${alasan}`,
              catatan: 'Sesi dibuat otomatis dari Edit History',
              source_type: 'Input Monitoring Web',
            })
            .select('id')
            .single();
          if (insLogErr || !createdLog?.id) throw insLogErr || new Error('Gagal membuat sesi tujuan.');
          destLogId = String(createdLog.id);
        }
      }

      const { data: conflictRows } = await supabase
        .from('monitoring_log_details')
        .select('id, value, value_text, status_isian')
        .eq('log_id', destLogId)
        .eq('item_id', destItemId)
        .neq('id', payload.detailId)
        .limit(1);

      if (conflictRows && conflictRows.length > 0) {
        if (!payload.overwriteConflict) {
          return {
            conflict: true,
            conflict_detail_id: String(conflictRows[0].id),
            existing_value: toStrictFiniteNumber(conflictRows[0].value),
            existing_value_text: (conflictRows[0].value_text as string | null) ?? null,
            existing_status: String(conflictRows[0].status_isian || 'Normal'),
            dest_log_date: destDate,
            dest_shift: destShift,
            dest_item_name: destItemName,
            detail_id: payload.detailId,
            log_id: destLogId,
            value: payload.oldValue,
            value_text: payload.oldValueText,
            is_off: false,
            status_isian: payload.oldStatus,
            catatan: payload.oldCatatan,
          };
        }
        await supabase.from('monitoring_log_details').delete().eq('id', conflictRows[0].id);
      }

      const isOff = payload.statusChoice === 'OFF';
      const isRusak = payload.statusChoice === 'Rusak';
      const dbStatus: MonitoringStatusIsian = isOff
        ? 'OFF'
        : isRusak
        ? 'Bahaya'
        : (payload.statusChoice as MonitoringStatusIsian);
      const isOut = dbStatus === 'Bahaya';
      const nextValueText = isOff
        ? null
        : isRusak
        ? destItemCode.startsWith('WM_')
          ? 'WM Rusak'
          : 'Rusak'
        : payload.valueText;

      const { error: detErr } = await supabase
        .from('monitoring_log_details')
        .update({
          log_id: destLogId,
          item_id: destItemId,
          value: numericVal,
          value_text: nextValueText,
          is_off: isOff,
          is_out_of_range: isOut,
          status_isian: dbStatus,
          catatan: payload.catatan.trim(),
        })
        .eq('id', payload.detailId);
      if (detErr) throw detErr;

      const { error: logErr } = await supabase
        .from('monitoring_logs')
        .update({
          is_revisi: true,
          alasan_koreksi: `[Edit ${destItemName}] ${editorName}: ${alasan}`,
        })
        .eq('id', destLogId);
      if (logErr) throw logErr;

      const oldDisplay = payload.oldValue !== null ? String(payload.oldValue) : payload.oldValueText || payload.oldStatus;
      const newDisplay = isOff ? 'OFF' : isRusak ? 'Rusak' : numericVal !== null ? String(numericVal) : nextValueText || dbStatus;

      await supabase.from('audit_logs').insert({
        user_id: payload.editorUserId || null,
        username: payload.editorUsername || editorName,
        aksi: 'EDIT_MONITORING_VALUE',
        modul: 'monitoring_suhu',
        table_name: 'monitoring_log_details',
        record_id: payload.detailId,
        detail: `Edit History ${payload.itemName} (${payload.logDate} S${payload.shift}): ${oldDisplay} -> ${destItemName} (${destDate} S${destShift}): ${newDisplay} | Alasan: ${alasan}`,
        old_data: {
          log_id: payload.logId,
          log_date: payload.logDate,
          shift: payload.shift,
          item_id: payload.itemId,
          item_name: payload.itemName,
          value: payload.oldValue,
          value_text: payload.oldValueText,
          status_isian: payload.oldStatus,
          catatan: payload.oldCatatan,
        },
        new_data: {
          log_id: destLogId,
          log_date: destDate,
          shift: destShift,
          item_id: destItemId,
          item_name: destItemName,
          value: numericVal,
          value_text: nextValueText,
          is_off: isOff,
          status_isian: dbStatus,
          status_pilihan: payload.statusChoice,
          catatan: payload.catatan.trim(),
          alasan_koreksi: alasan,
          edited_by: editorName,
          edited_at: new Date().toISOString(),
        },
      });

      return {
        conflict: false,
        detail_id: payload.detailId,
        log_id: destLogId,
        item_id: destItemId,
        log_date: destDate,
        shift: destShift,
        value: numericVal,
        value_text: nextValueText,
        is_off: isOff,
        status_isian: dbStatus,
        catatan: payload.catatan.trim(),
      };
    },
    onSuccess: (res) => {
      if (res?.conflict) return;
      queryClient.invalidateQueries({ queryKey: ['monitoring_telemetry_history'] });
      queryClient.invalidateQueries({ queryKey: ['energy_baseline_before_date'] });
      queryClient.invalidateQueries({ queryKey: ['monitoring_snapshot'] });
      queryClient.invalidateQueries({ queryKey: ['monitoring_logs'] });
      queryClient.invalidateQueries({ queryKey: ['monitoring_logs_by_date'] });
      queryClient.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

export interface AddMonitoringDetailPayload {
  logDate: string;
  shift: number;
  itemId: string;
  itemCode: string;
  itemName: string;
  value: number | null;
  valueText: string | null;
  statusChoice: EditMonitoringStatusChoice;
  catatan: string;
  alasanKoreksi: string;
  overwriteConflict?: boolean;
  callerRole?: UserRole | null;
  editorUserId?: string | null;
  editorUsername?: string | null;
  editorFullName?: string | null;
}

/**
 * Tambah item susulan pada suatu sesi tanggal & shift History Monitoring (Super Admin & Admin).
 */
export function useAddMonitoringDetail() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: AddMonitoringDetailPayload): Promise<EditMonitoringDetailResult> => {
      if (!isAdminOrSuper(payload.callerRole)) {
        throw new Error('Akses ditolak: hanya Super Admin dan Admin yang dapat menambah item susulan.');
      }
      const alasan = payload.alasanKoreksi.trim();
      if (alasan.length < 3) {
        throw new Error('Alasan penambahan item wajib diisi minimal 3 karakter.');
      }

      const numericVal =
        payload.statusChoice === 'OFF' || payload.statusChoice === 'Rusak'
          ? null
          : toStrictFiniteNumber(payload.value);

      const { data, error } = await supabase.rpc('rpc_admin_add_monitoring_detail', {
        p_log_date: payload.logDate,
        p_shift: payload.shift,
        p_item_id: payload.itemId,
        p_value: numericVal,
        p_value_text: payload.valueText,
        p_status_choice: payload.statusChoice,
        p_catatan: payload.catatan.trim(),
        p_alasan_koreksi: alasan,
        p_overwrite_conflict: Boolean(payload.overwriteConflict),
      });

      if (!error && data) {
        return data as EditMonitoringDetailResult;
      }

      const errCode = (error as { code?: string } | null)?.code || '';
      const errMsg = (error as { message?: string } | null)?.message || '';
      const isMissingRpc =
        errCode === 'PGRST202' ||
        errCode === '42883' ||
        errMsg.toLowerCase().includes('could not find the function') ||
        errMsg.toLowerCase().includes('rpc_admin_add_monitoring_detail');

      if (!isMissingRpc) {
        throw error || new Error('Gagal menambah item monitoring susulan.');
      }

      const editorName = payload.editorFullName || payload.editorUsername || 'Admin';
      const { data: existingLog } = await supabase
        .from('monitoring_logs')
        .select('id')
        .eq('log_date', payload.logDate)
        .eq('shift', payload.shift)
        .eq('mode', 'Normal')
        .maybeSingle();

      let logId: string;
      if (existingLog?.id) {
        logId = String(existingLog.id);
      } else {
        const { data: insLog, error: insLogErr } = await supabase
          .from('monitoring_logs')
          .insert({
            log_date: payload.logDate,
            shift: payload.shift,
            submitted_by: editorName,
            submitted_by_user_id: payload.editorUserId || null,
            submitted_at: new Date().toISOString(),
            mode: 'Normal',
            batch_code: `B${payload.logDate.replace(/-/g, '')}-S${payload.shift}-ADD`,
            versi_jadwal: 1,
            is_revisi: true,
            alasan_koreksi: `[Tambah ${payload.itemName}] ${editorName}: ${alasan}`,
            catatan: 'Penambahan item susulan',
            source_type: 'Input Monitoring Web',
          })
          .select('id')
          .single();
        if (insLogErr || !insLog?.id) throw insLogErr || new Error('Gagal membuat header sesi.');
        logId = String(insLog.id);
      }

      const { data: conflictRows } = await supabase
        .from('monitoring_log_details')
        .select('id, value, value_text, status_isian')
        .eq('log_id', logId)
        .eq('item_id', payload.itemId)
        .limit(1);

      const isOff = payload.statusChoice === 'OFF';
      const isRusak = payload.statusChoice === 'Rusak';
      const dbStatus: MonitoringStatusIsian = isOff
        ? 'OFF'
        : isRusak
        ? 'Bahaya'
        : (payload.statusChoice as MonitoringStatusIsian);
      const isOut = dbStatus === 'Bahaya';
      const nextValueText = isOff
        ? null
        : isRusak
        ? payload.itemCode.startsWith('WM_')
          ? 'WM Rusak'
          : 'Rusak'
        : payload.valueText;

      let detailId: string;
      if (conflictRows && conflictRows.length > 0) {
        if (!payload.overwriteConflict) {
          return {
            conflict: true,
            conflict_detail_id: String(conflictRows[0].id),
            existing_value: toStrictFiniteNumber(conflictRows[0].value),
            existing_value_text: (conflictRows[0].value_text as string | null) ?? null,
            existing_status: String(conflictRows[0].status_isian || 'Normal'),
            dest_log_date: payload.logDate,
            dest_shift: payload.shift,
            dest_item_name: payload.itemName,
            detail_id: String(conflictRows[0].id),
            log_id: logId,
            value: numericVal,
            value_text: nextValueText,
            is_off: isOff,
            status_isian: dbStatus,
            catatan: payload.catatan.trim(),
          };
        }
        detailId = String(conflictRows[0].id);
        const { error: updErr } = await supabase
          .from('monitoring_log_details')
          .update({
            value: numericVal,
            value_text: nextValueText,
            is_off: isOff,
            is_out_of_range: isOut,
            status_isian: dbStatus,
            catatan: payload.catatan.trim(),
          })
          .eq('id', detailId);
        if (updErr) throw updErr;
      } else {
        const { data: insertedDet, error: insDetErr } = await supabase
          .from('monitoring_log_details')
          .insert({
            log_id: logId,
            item_id: payload.itemId,
            value: numericVal,
            value_text: nextValueText,
            is_off: isOff,
            photo_url: null,
            photo_path: null,
            is_out_of_range: isOut,
            status_isian: dbStatus,
            catatan: payload.catatan.trim(),
          })
          .select('id')
          .single();
        if (insDetErr || !insertedDet?.id) throw insDetErr || new Error('Gagal menyisipkan item susulan.');
        detailId = String(insertedDet.id);
      }

      await supabase.from('audit_logs').insert({
        user_id: payload.editorUserId || null,
        username: payload.editorUsername || editorName,
        aksi: 'ADD_MONITORING_ITEM',
        modul: 'monitoring_suhu',
        table_name: 'monitoring_log_details',
        record_id: detailId,
        detail: `Tambah item susulan ${payload.itemName} (${payload.logDate} S${payload.shift}) | Alasan: ${alasan}`,
        new_data: {
          log_id: logId,
          log_date: payload.logDate,
          shift: payload.shift,
          item_id: payload.itemId,
          item_name: payload.itemName,
          value: numericVal,
          value_text: nextValueText,
          status_isian: dbStatus,
          catatan: payload.catatan.trim(),
          alasan_koreksi: alasan,
          added_by: editorName,
        },
      });

      return {
        conflict: false,
        detail_id: detailId,
        log_id: logId,
        item_id: payload.itemId,
        log_date: payload.logDate,
        shift: payload.shift,
        value: numericVal,
        value_text: nextValueText,
        is_off: isOff,
        status_isian: dbStatus,
        catatan: payload.catatan.trim(),
      };
    },
    onSuccess: (res) => {
      if (res?.conflict) return;
      queryClient.invalidateQueries({ queryKey: ['monitoring_telemetry_history'] });
      queryClient.invalidateQueries({ queryKey: ['energy_baseline_before_date'] });
      queryClient.invalidateQueries({ queryKey: ['monitoring_snapshot'] });
      queryClient.invalidateQueries({ queryKey: ['monitoring_logs'] });
      queryClient.invalidateQueries({ queryKey: ['monitoring_logs_by_date'] });
      queryClient.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

const LOCAL_TARIFF_KEY = 'mtccore_energy_tariffs_v2';
const LOCAL_FORMULA_KEY = 'mtccore_energy_formulas_v1';
const LOCAL_CT_KEY = 'mtccore_energy_ct_factors_v1';

function readLocalJson<T>(key: string): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeLocalJson(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // abaikan quota error
  }
}

/**
 * Mengambil konfigurasi Tarif Cost Rupiah & Rumus Custom Energi dari `public.app_settings`
 * (fallback aman ke preferensi lokal & standar LBI).
 */
export function useEnergyEmsConfig() {
  return useQuery({
    queryKey: ['energy_ems_config'],
    staleTime: 1000 * 60 * 5,
    queryFn: async (): Promise<{
      tariffs: EnergyTariffConfig;
      formulas: EnergyFormulaDef[];
      ctFactors: EnergyCtFactors;
      ctFactorsConfigured: boolean;
    }> => {
      const { data, error } = await supabase
        .from('app_settings')
        .select('key, value')
        .in('key', ['ENERGY_COST_TARIFFS', 'ENERGY_FORMULA_CONFIG', 'ENERGY_CT_FACTORS']);

      if (error || !data) {
        const localCt = readLocalJson(LOCAL_CT_KEY);
        return {
          tariffs: normalizeTariffConfig(readLocalJson(LOCAL_TARIFF_KEY) ?? DEFAULT_ENERGY_TARIFFS),
          formulas: normalizeFormulaList(readLocalJson(LOCAL_FORMULA_KEY) ?? DEFAULT_ENERGY_FORMULAS),
          ctFactors: normalizeCtFactors(localCt ?? {}),
          ctFactorsConfigured: Boolean(localCt && typeof localCt === 'object'),
        };
      }

      const map = new Map<string, unknown>();
      for (const row of data) {
        map.set(String(row.key), row.value);
      }

      const dbTariff = map.get('ENERGY_COST_TARIFFS');
      const dbFormula = map.get('ENERGY_FORMULA_CONFIG');
      const dbCt = map.get('ENERGY_CT_FACTORS');
      const localCt = readLocalJson(LOCAL_CT_KEY);

      const tariffs = normalizeTariffConfig(
        dbTariff && typeof dbTariff === 'object'
          ? dbTariff
          : readLocalJson(LOCAL_TARIFF_KEY) ?? DEFAULT_ENERGY_TARIFFS
      );
      const formulas = normalizeFormulaList(
        Array.isArray(dbFormula) && dbFormula.length > 0
          ? dbFormula
          : readLocalJson(LOCAL_FORMULA_KEY) ?? DEFAULT_ENERGY_FORMULAS
      );
      const hasDbCt = Boolean(dbCt && typeof dbCt === 'object' && !Array.isArray(dbCt));
      const ctFactors = normalizeCtFactors(hasDbCt ? dbCt : localCt ?? {});

      return {
        tariffs,
        formulas,
        ctFactors,
        ctFactorsConfigured: hasDbCt || Boolean(localCt && typeof localCt === 'object'),
      };
    },
  });
}

export function useSaveEnergyTariffs() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      tariffs: EnergyTariffConfig;
      callerRole?: UserRole | null;
    }): Promise<{ persistedToDb: boolean }> => {
      const normalized = normalizeTariffConfig(payload.tariffs);
      writeLocalJson(LOCAL_TARIFF_KEY, normalized);

      if (isAdminOrSuper(payload.callerRole)) {
        const { error } = await supabase.from('app_settings').upsert(
          {
            key: 'ENERGY_COST_TARIFFS',
            namespace: 'suhu',
            value: normalized,
            keterangan:
              'Tarif estimasi biaya energi Rupiah per satuan (Air Rp/m³, Gas Rp/m³, Listrik Rp/kWh BP, Rp/kWh LBP, Rp/kVArh & faktor_batas_aman)',
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'key' }
        );
        if (error) throw error;
        return { persistedToDb: true };
      }
      return { persistedToDb: false };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['energy_ems_config'] });
      queryClient.invalidateQueries({ queryKey: ['app_settings'] });
    },
  });
}

export function useSaveEnergyCtFactors() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      ctFactors: EnergyCtFactors;
      allMeterCodes?: string[];
      callerRole?: UserRole | null;
    }): Promise<{ persistedToDb: boolean }> => {
      const normalized = normalizeCtFactors(payload.ctFactors);
      writeLocalJson(LOCAL_CT_KEY, normalized);

      if (isAdminOrSuper(payload.callerRole)) {
        // Sinkronkan juga reset ×1 ke monitoring_items untuk meter listrik yang dikembalikan ke 1 maupun Air/Gas
        const rpcPayload: Record<string, number> = {};
        for (const code of payload.allMeterCodes || []) {
          const clean = code.trim();
          if (!clean) continue;
          rpcPayload[clean] = isElectricityMeterCode(clean) ? (normalized[clean] ?? 1) : 1;
        }
        for (const [code, val] of Object.entries(normalized)) {
          rpcPayload[code] = val;
        }

        const { error: rpcErr } = await supabase.rpc('rpc_save_energy_ct_factors', {
          p_factors: rpcPayload,
        });
        if (!rpcErr) {
          return { persistedToDb: true };
        }
        const { error } = await supabase.from('app_settings').upsert(
          {
            key: 'ENERGY_CT_FACTORS',
            namespace: 'suhu',
            value: normalized,
            keterangan: 'Faktor pengali rasio CT/PT khusus meteran listrik (default 1)',
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'key' }
        );
        if (error) throw error;
        return { persistedToDb: true };
      }
      return { persistedToDb: false };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['energy_ems_config'] });
      queryClient.invalidateQueries({ queryKey: ['monitoring_items'] });
      queryClient.invalidateQueries({ queryKey: ['monitoring_snapshot'] });
      queryClient.invalidateQueries({ queryKey: ['app_settings'] });
    },
  });
}

export function useSaveEnergyFormulas() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      formulas: EnergyFormulaDef[];
      callerRole?: UserRole | null;
    }): Promise<{ persistedToDb: boolean }> => {
      const normalized = normalizeFormulaList(payload.formulas);
      writeLocalJson(LOCAL_FORMULA_KEY, normalized);

      if (isAdminOrSuper(payload.callerRole)) {
        const { error } = await supabase.from('app_settings').upsert(
          {
            key: 'ENERGY_FORMULA_CONFIG',
            namespace: 'suhu',
            value: normalized,
            keterangan:
              'Konfigurasi custom rumus penjumlahan/pengurangan/perkalian/pembagian meteran Energi (Air, Gas, Listrik kWh & kVArh)',
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'key' }
        );
        if (error) throw error;
        return { persistedToDb: true };
      }
      return { persistedToDb: false };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['energy_ems_config'] });
      queryClient.invalidateQueries({ queryKey: ['app_settings'] });
    },
  });
}
