import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { withUploadGuard } from '../stores/useUploadGuardStore';
import type { LbiAreaKey, LbiConditionStatus, LbiLayerKey } from '../modules/lbi/lbiConstants';

export interface LbiArea {
  id: string;
  area_key: LbiAreaKey;
  title: string;
  gedung: string;
  canvas_width: number;
  canvas_height: number;
  sort_order: number;
  typography: {
    roomFontFamily?: string;
    lampFontFamily?: string;
    lampFontSize?: number;
    roomFontSize?: number;
  };
  monitor_config: Record<string, unknown>;
  updated_at: string;
}

export interface LbiCadShape {
  id: string;
  area_id: string;
  shape_code: string;
  shape_type: 'rect' | 'line' | 'door' | 'pencil';
  x: number;
  y: number;
  w: number;
  h: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  size: number;
  rotation: number;
  flip?: boolean;
  points: { x: number; y: number }[];
  stroke: string;
  stroke_width: number;
  fill: string;
  dashed: boolean;
  sort_order: number;
}

export interface LbiRoomLabel {
  id: string;
  area_id: string;
  label_code: string;
  name: string;
  x_pct: number;
  y_pct: number;
  custom_font_size: number;
  rotation: number;
  sort_order: number;
}

export interface LbiMasterSpec {
  id: string;
  spec_code: string;
  layer_key: LbiLayerKey;
  name: string;
  item_type: string;
  brand: string;
  watt: string;
  target_hours: number;
  sparepart_id: string | null;
  kode_part: string;
  default_props: Record<string, unknown>;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface LbiItemExtraProps {
  kapasitas?: string;
  freon?: string;
  jadwal_pm?: string;
  backupMinutes?: number;
  batteryLifeMonths?: number;
  batteryDate?: string;
  lastTestMinutes?: number;
  nvrChannel?: string;
  ratingA?: number;
  loadA?: number;
  voltage?: number;
  thermoIntervalDays?: number;
  lastThermoDate?: string;
  maxTempC?: number;
  notes?: string;
  [key: string]: unknown;
}

export interface LbiLayoutItemHealth {
  id: string;
  area_id: string;
  area_key: LbiAreaKey;
  area_title: string;
  area_gedung: string;
  layer_key: LbiLayerKey;
  item_code: string;
  item_type: string;
  room_name: string;
  x_pct: number;
  y_pct: number;
  rotation: number;
  scale: number;
  status: LbiConditionStatus;
  master_spec_id: string | null;
  master_spec_code: string | null;
  master_spec_name: string | null;
  sparepart_id: string | null;
  sparepart_code: string | null;
  sparepart_name: string | null;
  sparepart_stock: number | null;
  sparepart_unit: string | null;
  asset_id: string | null;
  linked_asset_code: string | null;
  linked_asset_name: string | null;
  linked_asset_status: string | null;
  pm_plan_id: string | null;
  linked_pm_plan_code: string | null;
  linked_pm_frekuensi: string | null;
  spec_name: string;
  brand: string;
  model: string;
  watt: string;
  installed_at: string;
  daily_hours: number;
  target_hours: number;
  effective_target_hours: number | null;
  pcs: number;
  rusak_pcs: number;
  extra_props: LbiItemExtraProps;
  jam_terpakai: number;
  wear_pct: number;
  effective_condition: LbiConditionStatus;
  created_at: string;
  updated_at: string;
}

export interface LbiInspectionReport {
  id: string;
  report_code: string;
  area_id: string;
  layer_key: LbiLayerKey | 'all';
  inspection_date: string;
  shift: number;
  inspector_id: string | null;
  inspector_name: string;
  total_items: number;
  normal_count: number;
  warning_count: number;
  broken_count: number;
  notes: string;
  status: 'Draft' | 'Selesai';
  created_at: string;
  lbi_areas?: { area_key: LbiAreaKey; title: string } | null;
}

export interface LbiInspectionItemRow {
  id: string;
  report_id: string;
  layout_item_id: string | null;
  item_code: string;
  room_name: string;
  condition_status: LbiConditionStatus;
  checked: boolean;
  checklist_data: Record<string, unknown>;
  wear_pct: number;
  note: string;
}

export interface LbiReplacementHistoryRow {
  id: string;
  replacement_code: string;
  layout_item_id: string | null;
  area_id: string;
  layer_key: LbiLayerKey;
  item_code: string;
  room_name: string;
  replaced_at: string;
  action_type: 'ganti_komponen' | 'ganti_baterai' | 'perbaikan' | 'reset_jam';
  reason: string;
  sparepart_id: string | null;
  sparepart_code: string;
  sparepart_name: string;
  qty_used: number;
  previous_installed_at: string | null;
  previous_hours: number;
  activity_log_id: string | null;
  activity_code: string;
  sparepart_tx_id: string | null;
  mutasi_code: string;
  performed_by: string | null;
  performed_by_name: string;
  notes: string;
  lbi_areas?: { area_key: LbiAreaKey; title: string } | null;
}

export interface LinkedAssetWoRow {
  id: string;
  wo_number: string;
  status: string;
  priority: string;
  issue_description: string;
  action_taken: string | null;
  created_at: string;
}

export interface LinkedAssetPmHistoryRow {
  id: string;
  history_code: string;
  tanggal: string;
  frekuensi: string;
  hasil: string;
  teknisi_1: string;
  catatan: string;
}

export interface LinkedAssetActivityRow {
  id: string;
  activity_code: string | null;
  tanggal: string;
  shift: number;
  pic_names: string;
  problems: string;
  do_action: string;
  status: string;
}

export interface LbiItemCardHistory {
  workOrders: LinkedAssetWoRow[];
  pmHistories: LinkedAssetPmHistoryRow[];
  activities: LinkedAssetActivityRow[];
  replacements: LbiReplacementHistoryRow[];
}

export function useLbiAreas() {
  return useQuery({
    queryKey: ['lbi_areas'],
    staleTime: 1000 * 60 * 5,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('lbi_areas')
        .select('*')
        .order('sort_order', { ascending: true });
      if (error) throw error;
      return (data || []) as LbiArea[];
    },
  });
}

export function useLbiCadShapes(areaId?: string | null) {
  return useQuery({
    queryKey: ['lbi_cad_shapes', areaId || 'all'],
    staleTime: 1000 * 60 * 5,
    queryFn: async () => {
      let query = supabase
        .from('lbi_cad_shapes')
        .select('*')
        .order('sort_order', { ascending: true });
      if (areaId) {
        query = query.eq('area_id', areaId);
      }
      const { data, error } = await query;
      if (error) throw error;
      return (data || []) as LbiCadShape[];
    },
  });
}

export function useLbiRoomLabels(areaId?: string | null) {
  return useQuery({
    queryKey: ['lbi_room_labels', areaId || 'all'],
    staleTime: 1000 * 60 * 5,
    queryFn: async () => {
      let query = supabase
        .from('lbi_room_labels')
        .select('*')
        .order('sort_order', { ascending: true });
      if (areaId) {
        query = query.eq('area_id', areaId);
      }
      const { data, error } = await query;
      if (error) throw error;
      return (data || []) as LbiRoomLabel[];
    },
  });
}

export function useLbiItemsHealth(areaId?: string | null) {
  return useQuery({
    queryKey: ['lbi_items', areaId || 'all'],
    staleTime: 1000 * 60 * 5,
    queryFn: async () => {
      let query = supabase
        .from('v_lbi_items_health')
        .select('*')
        .order('room_name', { ascending: true })
        .order('item_code', { ascending: true });
      if (areaId) {
        query = query.eq('area_id', areaId);
      }
      const { data, error } = await query;
      if (error) throw error;
      return (data || []) as LbiLayoutItemHealth[];
    },
  });
}

export function useLbiMasterSpecs() {
  return useQuery({
    queryKey: ['lbi_master_specs'],
    staleTime: 1000 * 60 * 5,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('lbi_master_specs')
        .select('*')
        .order('layer_key', { ascending: true })
        .order('name', { ascending: true });
      if (error) throw error;
      return (data || []) as LbiMasterSpec[];
    },
  });
}

export function useLbiInspectionReports(limit = 200) {
  return useQuery({
    queryKey: ['lbi_inspections', limit],
    staleTime: 1000 * 60 * 5,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('lbi_inspection_reports')
        .select('*, lbi_areas(area_key, title)')
        .order('inspection_date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error) throw error;
      return (data || []) as LbiInspectionReport[];
    },
  });
}

export function useLbiInspectionDetail(reportId?: string | null) {
  return useQuery({
    queryKey: ['lbi_inspection_items', reportId],
    enabled: Boolean(reportId),
    staleTime: 1000 * 60 * 5,
    queryFn: async () => {
      if (!reportId) return [];
      const { data, error } = await supabase
        .from('lbi_inspection_items')
        .select('*')
        .eq('report_id', reportId)
        .order('room_name', { ascending: true })
        .order('item_code', { ascending: true });
      if (error) throw error;
      return (data || []) as LbiInspectionItemRow[];
    },
  });
}

export function useLbiReplacementHistory(limit = 250) {
  return useQuery({
    queryKey: ['lbi_replacements', limit],
    staleTime: 1000 * 60 * 5,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('lbi_replacement_history')
        .select('*, lbi_areas(area_key, title)')
        .order('replaced_at', { ascending: false })
        .limit(limit);
      if (error) throw error;
      return (data || []) as LbiReplacementHistoryRow[];
    },
  });
}

/**
 * Memuat riwayat terpadu layaknya Kartu Mesin untuk titik AC Unit, Air Curtain, atau titik yang ditautkan ke `master_assets`.
 */
export function useLbiItemCardHistory(
  layoutItemId?: string | null,
  assetId?: string | null,
  itemCode?: string | null
) {
  return useQuery({
    queryKey: ['lbi_item_card_history', layoutItemId, assetId, itemCode],
    enabled: Boolean(layoutItemId),
    staleTime: 1000 * 60 * 2,
    queryFn: async (): Promise<LbiItemCardHistory> => {
      const [repRes, woRes, pmRes, actRes] = await Promise.all([
        layoutItemId
          ? supabase
              .from('lbi_replacement_history')
              .select('*, lbi_areas(area_key, title)')
              .eq('layout_item_id', layoutItemId)
              .order('replaced_at', { ascending: false })
              .limit(30)
          : Promise.resolve({ data: [], error: null }),
        assetId
          ? supabase
              .from('work_orders')
              .select('id, wo_number, status, priority, problem_description, action_taken, created_at')
              .eq('asset_id', assetId)
              .is('deleted_at', null)
              .order('created_at', { ascending: false })
              .limit(20)
          : Promise.resolve({ data: [], error: null }),
        assetId
          ? supabase
              .from('pm_histories')
              .select('id, history_code, tanggal, frekuensi, hasil, teknisi_1, catatan')
              .eq('asset_id', assetId)
              .order('tanggal', { ascending: false })
              .limit(20)
          : Promise.resolve({ data: [], error: null }),
        assetId
          ? supabase
              .from('activity_logs')
              .select('id, activity_code, tanggal, shift, pic_names, problems, do_action, status')
              .eq('asset_id', assetId)
              .is('deleted_at', null)
              .order('tanggal', { ascending: false })
              .limit(20)
          : itemCode
          ? supabase
              .from('activity_logs')
              .select('id, activity_code, tanggal, shift, pic_names, problems, do_action, status')
              .eq('id_mesin', itemCode)
              .is('deleted_at', null)
              .order('tanggal', { ascending: false })
              .limit(20)
          : Promise.resolve({ data: [], error: null }),
      ]);

      if (repRes.error) throw repRes.error;
      if (woRes.error) throw woRes.error;
      if (pmRes.error) throw pmRes.error;
      if (actRes.error) throw actRes.error;

      return {
        replacements: (repRes.data || []) as LbiReplacementHistoryRow[],
        workOrders: ((woRes.data || []) as Array<{
          id: string;
          wo_number: string;
          status: string;
          priority: string;
          problem_description: string;
          action_taken: string | null;
          created_at: string;
        }>).map((w) => ({
          id: w.id,
          wo_number: w.wo_number,
          status: w.status,
          priority: w.priority,
          issue_description: w.problem_description || '',
          action_taken: w.action_taken,
          created_at: w.created_at,
        })),
        pmHistories: (pmRes.data || []) as LinkedAssetPmHistoryRow[],
        activities: (actRes.data || []) as LinkedAssetActivityRow[],
      };
    },
  });
}

export interface ReplaceComponentInput {
  layout_item_id: string;
  action_type: 'ganti_komponen' | 'ganti_baterai' | 'perbaikan' | 'reset_jam';
  reason: string;
  sparepart_id?: string | null;
  qty_used?: number;
  notes?: string;
  new_spec_name?: string | null;
  new_brand?: string | null;
  new_installed_at?: string | null;
}

export function useLbiReplaceComponent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: ReplaceComponentInput) => {
      return withUploadGuard(async () => {
        const { data, error } = await supabase.rpc('rpc_lbi_replace_component', {
          p_layout_item_id: input.layout_item_id,
          p_action_type: input.action_type,
          p_reason: input.reason,
          p_sparepart_id: input.sparepart_id || null,
          p_qty_used: input.qty_used ?? 0,
          p_notes: input.notes ?? '',
          p_new_spec_name: input.new_spec_name || null,
          p_new_brand: input.new_brand || null,
          p_new_installed_at: input.new_installed_at || null,
        });
        if (error) throw error;
        return data as {
          replacement_id: string;
          replacement_code: string;
          activity_id: string;
          activity_code: string;
          mutasi_code: string;
          new_stock: number | null;
        };
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['lbi_items'] });
      qc.invalidateQueries({ queryKey: ['lbi_replacements'] });
      qc.invalidateQueries({ queryKey: ['lbi_item_card_history'] });
      qc.invalidateQueries({ queryKey: ['spareparts'] });
      qc.invalidateQueries({ queryKey: ['gudang_tx'] });
      qc.invalidateQueries({ queryKey: ['activity_logs'] });
    },
  });
}

export interface SubmitInspectionItemPayload {
  layout_item_id: string;
  condition_status: LbiConditionStatus;
  checked: boolean;
  checklist_data: Record<string, unknown>;
  wear_pct: number;
  note: string;
}

export interface SubmitInspectionInput {
  area_id: string;
  layer_key: LbiLayerKey | 'all';
  shift: number;
  notes: string;
  items: SubmitInspectionItemPayload[];
}

export function useLbiSubmitInspection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: SubmitInspectionInput) => {
      return withUploadGuard(async () => {
        const { data, error } = await supabase.rpc('rpc_lbi_submit_inspection', {
          p_area_id: input.area_id,
          p_layer_key: input.layer_key,
          p_shift: input.shift,
          p_notes: input.notes,
          p_items: input.items,
        });
        if (error) throw error;
        return data as {
          report_id: string;
          report_code: string;
          total_items: number;
          normal_count: number;
          warning_count: number;
          broken_count: number;
        };
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['lbi_items'] });
      qc.invalidateQueries({ queryKey: ['lbi_inspections'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useLbiSaveCadBatch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      area_id: string;
      shapes: Omit<LbiCadShape, 'id' | 'area_id'>[];
      rooms: Omit<LbiRoomLabel, 'id' | 'area_id'>[];
      typography?: Record<string, unknown> | null;
    }) => {
      const { data, error } = await supabase.rpc('rpc_lbi_save_cad_batch', {
        p_area_id: payload.area_id,
        p_shapes: payload.shapes,
        p_rooms: payload.rooms,
        p_typography: payload.typography ?? null,
      });
      if (error) throw error;
      return data as { area_id: string; shapes_saved: number; rooms_saved: number };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['lbi_areas'] });
      qc.invalidateQueries({ queryKey: ['lbi_cad_shapes'] });
      qc.invalidateQueries({ queryKey: ['lbi_room_labels'] });
    },
  });
}

export interface UpsertLbiItemInput {
  id?: string;
  area_id: string;
  layer_key: LbiLayerKey;
  item_code: string;
  item_type: string;
  room_name: string;
  x_pct: number;
  y_pct: number;
  rotation?: number;
  scale?: number;
  status?: LbiConditionStatus;
  master_spec_id?: string | null;
  sparepart_id?: string | null;
  asset_id?: string | null;
  pm_plan_id?: string | null;
  spec_name?: string;
  brand?: string;
  model?: string;
  watt?: string;
  installed_at?: string;
  daily_hours?: number;
  target_hours?: number;
  pcs?: number;
  rusak_pcs?: number;
  extra_props?: LbiItemExtraProps;
}

export function useLbiUpsertItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: UpsertLbiItemInput) => {
      const payload = {
        area_id: input.area_id,
        layer_key: input.layer_key,
        item_code: input.item_code.trim(),
        item_type: input.item_type,
        room_name: input.room_name.trim(),
        x_pct: Math.min(100, Math.max(0, Number(input.x_pct))),
        y_pct: Math.min(100, Math.max(0, Number(input.y_pct))),
        rotation: Number(input.rotation ?? 0),
        scale: Math.min(4, Math.max(0.3, Number(input.scale ?? 1))),
        status: input.status ?? 'normal',
        master_spec_id: input.master_spec_id || null,
        sparepart_id: input.sparepart_id || null,
        asset_id: input.asset_id || null,
        pm_plan_id: input.pm_plan_id || null,
        spec_name: (input.spec_name ?? '').trim(),
        brand: (input.brand ?? '').trim(),
        model: (input.model ?? '').trim(),
        watt: (input.watt ?? '').trim(),
        installed_at: input.installed_at || new Date().toISOString().slice(0, 10),
        daily_hours: Math.min(24, Math.max(0, Number(input.daily_hours ?? 16))),
        target_hours: Math.max(0, Number(input.target_hours ?? 12000)),
        pcs: Math.max(1, Math.round(Number(input.pcs ?? 1))),
        rusak_pcs: Math.max(0, Math.round(Number(input.rusak_pcs ?? 0))),
        extra_props: input.extra_props ?? {},
        updated_at: new Date().toISOString(),
      };

      if (input.id) {
        const { data, error } = await supabase
          .from('lbi_layout_items')
          .update(payload)
          .eq('id', input.id)
          .select('*')
          .single();
        if (error) throw error;
        return data;
      }

      const { data, error } = await supabase
        .from('lbi_layout_items')
        .insert(payload)
        .select('*')
        .single();
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['lbi_items'] });
    },
  });
}

export function useLbiDeleteItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (itemId: string) => {
      const { error } = await supabase.from('lbi_layout_items').delete().eq('id', itemId);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['lbi_items'] });
    },
  });
}

export function useLbiUpsertMasterSpec() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      id?: string;
      spec_code: string;
      layer_key: LbiLayerKey;
      name: string;
      item_type: string;
      brand?: string;
      watt?: string;
      target_hours?: number;
      sparepart_id?: string | null;
      kode_part?: string;
      default_props?: Record<string, unknown>;
      is_active?: boolean;
    }) => {
      const payload = {
        spec_code: input.spec_code.trim(),
        layer_key: input.layer_key,
        name: input.name.trim(),
        item_type: input.item_type,
        brand: (input.brand ?? '').trim(),
        watt: (input.watt ?? '').trim(),
        target_hours: Math.max(0, Number(input.target_hours ?? 12000)),
        sparepart_id: input.sparepart_id || null,
        kode_part: (input.kode_part ?? '').trim(),
        default_props: input.default_props ?? {},
        is_active: input.is_active ?? true,
        updated_at: new Date().toISOString(),
      };
      if (input.id) {
        const { data, error } = await supabase
          .from('lbi_master_specs')
          .update(payload)
          .eq('id', input.id)
          .select('*')
          .single();
        if (error) throw error;
        return data;
      }
      const { data, error } = await supabase
        .from('lbi_master_specs')
        .insert(payload)
        .select('*')
        .single();
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['lbi_master_specs'] });
      qc.invalidateQueries({ queryKey: ['lbi_items'] });
    },
  });
}

export function useLbiDeleteMasterSpec() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (specId: string) => {
      const { error } = await supabase.from('lbi_master_specs').delete().eq('id', specId);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['lbi_master_specs'] });
    },
  });
}

export function useLbiImportLegacyJson() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { payload: Record<string, unknown>; replaceExisting: boolean }) => {
      const { data, error } = await supabase.rpc('rpc_lbi_import_legacy_json', {
        p_payload: input.payload,
        p_replace_existing: input.replaceExisting,
      });
      if (error) throw error;
      return data as {
        specs_imported: number;
        shapes_imported: number;
        rooms_imported: number;
        items_imported: number;
      };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['lbi_areas'] });
      qc.invalidateQueries({ queryKey: ['lbi_cad_shapes'] });
      qc.invalidateQueries({ queryKey: ['lbi_room_labels'] });
      qc.invalidateQueries({ queryKey: ['lbi_master_specs'] });
      qc.invalidateQueries({ queryKey: ['lbi_items'] });
    },
  });
}
