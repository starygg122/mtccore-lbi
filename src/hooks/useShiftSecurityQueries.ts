import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import type { GeofenceZone, GpsCoordsPayload } from '../utils/deviceAndLocationGuard';
import {
  DEFAULT_SHIFT_RULES,
  type ShiftCode,
  type ShiftRuleConfig,
} from '../store/useShiftSessionStore';

export type DeviceStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';

export interface RegisteredDeviceRecord {
  id: string;
  device_token: string;
  device_label: string | null;
  user_agent: string | null;
  last_ip: string | null;
  last_gps: GpsCoordsPayload | null;
  requested_by_email: string | null;
  status: DeviceStatus;
  approved_at: string | null;
  approved_by: string | null;
  rejected_at: string | null;
  suspended_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface UserAllowedDeviceRecord {
  id: string;
  user_id: string;
  device_id: string;
  assigned_by: string | null;
  created_at: string;
}

export interface DeviceAccessLogRecord {
  id: string;
  device_token: string;
  user_id: string | null;
  user_email: string | null;
  user_role: string | null;
  ip_address: string | null;
  gps_coords: GpsCoordsPayload | null;
  user_agent: string | null;
  access_status: string;
  created_at: string;
}

export interface FactorySecurityConfigRecord {
  id: number;
  enforce_device_lock: boolean;
  enforce_ip_whitelist: boolean;
  enforce_geofencing: boolean;
  allowed_public_ips: string[];
  geofence_zones: GeofenceZone[];
  updated_at: string;
}

export function useRegisteredDevices(enabled = true) {
  return useQuery({
    queryKey: ['registered_devices'],
    enabled,
    staleTime: 1000 * 30,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('registered_devices')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data || []) as RegisteredDeviceRecord[];
    },
  });
}

export function usePendingDevicesCount(enabled = true) {
  return useQuery({
    queryKey: ['registered_devices', 'pending_count'],
    enabled,
    staleTime: 1000 * 30,
    queryFn: async () => {
      const { count, error } = await supabase
        .from('registered_devices')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'PENDING');
      if (error) return 0;
      return count || 0;
    },
  });
}

export function useUpdateDeviceStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      device_id: string;
      status: DeviceStatus;
      device_label?: string | null;
    }) => {
      const { data, error } = await supabase.rpc('rpc_super_admin_update_device', {
        p_device_id: params.device_id,
        p_status: params.status,
        p_device_label: params.device_label ?? null,
      });
      if (error) throw error;
      return data as RegisteredDeviceRecord;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['registered_devices'] });
      qc.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

export function useDeleteRegisteredDevice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (deviceId: string) => {
      const { data, error } = await supabase
        .from('registered_devices')
        .delete()
        .eq('id', deviceId)
        .select('id');
      if (error) throw error;
      if (!data || data.length === 0) {
        throw new Error(
          'Perangkat gagal dihapus (pastikan akun memiliki hak akses Super Admin dan policy DELETE RLS sudah aktif).'
        );
      }
      return deviceId;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['registered_devices'] });
      qc.invalidateQueries({ queryKey: ['user_allowed_devices'] });
      qc.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

export function useUserAllowedDevices(authUserId?: string | null) {
  return useQuery({
    queryKey: ['user_allowed_devices', authUserId || 'all'],
    enabled: Boolean(authUserId),
    staleTime: 1000 * 30,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('user_allowed_devices')
        .select('*')
        .eq('user_id', authUserId!);
      if (error) throw error;
      return (data || []) as UserAllowedDeviceRecord[];
    },
  });
}

export function useAllUserAllowedDevices(enabled = true) {
  return useQuery({
    queryKey: ['user_allowed_devices', 'all'],
    enabled,
    staleTime: 1000 * 60,
    queryFn: async () => {
      const { data, error } = await supabase.from('user_allowed_devices').select('*');
      if (error) throw error;
      return (data || []) as UserAllowedDeviceRecord[];
    },
  });
}

export function useSetUserAllowedDevices() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: { auth_user_id: string; device_ids: string[] }) => {
      const { data, error } = await supabase.rpc('rpc_super_admin_set_user_devices', {
        p_user_id: params.auth_user_id,
        p_device_ids: params.device_ids,
      });
      if (error) throw error;
      return data as { user_id: string; assigned_count: number };
    },
    onSuccess: (_res, vars) => {
      qc.invalidateQueries({ queryKey: ['user_allowed_devices'] });
      qc.invalidateQueries({ queryKey: ['user_allowed_devices', vars.auth_user_id] });
      qc.invalidateQueries({ queryKey: ['audit_logs'] });
    },
  });
}

export function useShiftRulesConfig() {
  return useQuery({
    queryKey: ['shift_rules_config'],
    staleTime: 1000 * 60 * 2,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('shift_rules_config')
        .select('*')
        .order('shift_code', { ascending: true });
      if (error || !data || data.length === 0) return DEFAULT_SHIFT_RULES;
      return data as ShiftRuleConfig[];
    },
  });
}

export function useSaveShiftRuleConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      shift_code: ShiftCode;
      shift_name: string;
      work_start: string;
      work_end: string;
      input_start: string;
      input_end: string;
      extend_minutes: number;
      max_technician_slots: number;
      updated_by_auth_id?: string | null;
    }) => {
      const normalizeTime = (t: string) => (t.length === 5 ? `${t}:00` : t);
      const { error } = await supabase
        .from('shift_rules_config')
        .update({
          shift_name: params.shift_name,
          work_start: normalizeTime(params.work_start),
          work_end: normalizeTime(params.work_end),
          input_start: normalizeTime(params.input_start),
          input_end: normalizeTime(params.input_end),
          extend_minutes: Math.max(0, Math.round(params.extend_minutes)),
          max_technician_slots: Math.max(1, Math.round(params.max_technician_slots)),
          updated_by: params.updated_by_auth_id || null,
          updated_at: new Date().toISOString(),
        })
        .eq('shift_code', params.shift_code);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['shift_rules_config'] });
      qc.invalidateQueries({ queryKey: ['shift_schedules'] });
    },
  });
}

export function useFactorySecurityConfig() {
  return useQuery({
    queryKey: ['factory_security_config'],
    staleTime: 1000 * 30,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('factory_security_config')
        .select('*')
        .eq('id', 1)
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        return {
          id: 1,
          enforce_device_lock: true,
          enforce_ip_whitelist: true,
          enforce_geofencing: true,
          allowed_public_ips: [],
          geofence_zones: [],
          updated_at: new Date().toISOString(),
        } as FactorySecurityConfigRecord;
      }
      return {
        ...data,
        allowed_public_ips: Array.isArray(data.allowed_public_ips)
          ? data.allowed_public_ips
          : [],
        geofence_zones: Array.isArray(data.geofence_zones)
          ? (data.geofence_zones as GeofenceZone[])
          : [],
      } as FactorySecurityConfigRecord;
    },
  });
}

export function useSaveFactorySecurityConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (patch: Partial<Omit<FactorySecurityConfigRecord, 'id' | 'updated_at'>>) => {
      const { data, error } = await supabase
        .from('factory_security_config')
        .update({
          ...patch,
          updated_at: new Date().toISOString(),
        })
        .eq('id', 1)
        .select('*')
        .single();
      if (error) throw error;
      return data as FactorySecurityConfigRecord;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['factory_security_config'] });
    },
  });
}

export function useDeviceAccessLogs(limit = 200) {
  return useQuery({
    queryKey: ['device_access_logs', limit],
    staleTime: 1000 * 30,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('device_access_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error) throw error;
      return (data || []) as DeviceAccessLogRecord[];
    },
  });
}
