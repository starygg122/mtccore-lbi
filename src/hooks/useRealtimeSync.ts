import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useTabStore } from '../stores/useTabStore';
import { useMasterLocationStore } from '../stores/useMasterLocationStore';
import { ALWAYS_ACTIVE_REALTIME_KEYS, MODULE_QUERY_KEYS } from '../lib/tabQueryKeys';
import { REALTIME_RESUBSCRIBE_EVENT } from './useRealtimeReconnect';

export function useRealtimeSync() {
  const queryClient = useQueryClient();
  const timersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const [resubscribeNonce, setResubscribeNonce] = useState(0);

  useEffect(() => {
    const scheduleInvalidate = (key: string) => {
      if (timersRef.current[key]) {
        clearTimeout(timersRef.current[key]);
      }
      timersRef.current[key] = setTimeout(() => {
        const { tabs, activeTabId } = useTabStore.getState();
        const activeTab = tabs.find((t) => t.id === activeTabId);
        const activeModuleKeys = activeTab ? MODULE_QUERY_KEYS[activeTab.moduleKey] : undefined;
        const shouldRefetchNow =
          ALWAYS_ACTIVE_REALTIME_KEYS.has(key) ||
          Boolean(activeModuleKeys && activeModuleKeys.includes(key));

        queryClient.invalidateQueries({
          queryKey: [key],
          refetchType: shouldRefetchNow ? 'active' : 'none',
        });
        delete timersRef.current[key];
      }, 300);
    };

    const channel = supabase
      .channel('cmms-global-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'master_spareparts' },
        () => {
          scheduleInvalidate('spareparts');
          scheduleInvalidate('gudang_stock_rekap');
          scheduleInvalidate('work_orders');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'sparepart_uom_conversions' },
        () => {
          scheduleInvalidate('spareparts');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'sparepart_transactions' },
        () => {
          scheduleInvalidate('spareparts');
          scheduleInvalidate('gudang_stock_rekap');
          scheduleInvalidate('gudang_tx');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'purchase_requests' },
        () => {
          scheduleInvalidate('gudang_pr');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'purchase_request_items' },
        () => {
          scheduleInvalidate('gudang_pr');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'purchase_orders' },
        () => {
          scheduleInvalidate('gudang_po');
          scheduleInvalidate('gudang_vendor_ratings');
          scheduleInvalidate('gudang_vendor_matrix');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'purchase_order_items' },
        () => {
          scheduleInvalidate('gudang_po');
          scheduleInvalidate('gudang_vendor_ratings');
          scheduleInvalidate('gudang_vendor_matrix');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'receiving_orders' },
        () => {
          scheduleInvalidate('gudang_ro');
          scheduleInvalidate('gudang_ro_spending');
          scheduleInvalidate('gudang_po');
          scheduleInvalidate('spareparts');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'receiving_order_items' },
        () => {
          scheduleInvalidate('gudang_ro');
          scheduleInvalidate('gudang_ro_spending');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'sparepart_reservations' },
        () => {
          scheduleInvalidate('gudang_reservations');
          scheduleInvalidate('spareparts');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'material_requests' },
        () => {
          scheduleInvalidate('gudang_requests');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'material_request_items' },
        () => {
          scheduleInvalidate('gudang_requests');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'new_item_purchase_requests' },
        () => {
          scheduleInvalidate('new_item_purchase_requests');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'new_item_purchase_request_items' },
        () => {
          scheduleInvalidate('new_item_purchase_requests');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'stock_opnames' },
        () => {
          scheduleInvalidate('gudang_opnames');
          scheduleInvalidate('spareparts');
          scheduleInvalidate('gudang_tx');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'work_orders' },
        () => {
          scheduleInvalidate('work_orders');
          scheduleInvalidate('work_orders_deleted');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'master_assets' },
        (payload) => {
          scheduleInvalidate('assets');
          scheduleInvalidate('master_assets_full');
          scheduleInvalidate('pm_plans');
          scheduleInvalidate('pm_histories');
          scheduleInvalidate('pm_checklist_templates');
          scheduleInvalidate('pm_schedule_revisions');
          scheduleInvalidate('activity_logs');
          scheduleInvalidate('activity_outstandings');
          scheduleInvalidate('work_orders');
          scheduleInvalidate('machine_issue_reports');
          scheduleInvalidate('lbi_items');
          scheduleInvalidate('lbi_item_card_history');
          scheduleInvalidate('qr_print_logs');
          scheduleInvalidate('gudang_requests');
          scheduleInvalidate('gudang_pr');
          scheduleInvalidate('new_item_purchase_requests');
          if (payload.eventType === 'UPDATE' && payload.new && typeof payload.new === 'object') {
            const nextRow = payload.new as {
              id?: string;
              asset_name?: string;
              asset_code?: string;
              lokasi?: string;
            };
            if (nextRow.id && nextRow.asset_name) {
              useTabStore.getState().syncMachineTabsMetadata({
                id: nextRow.id,
                asset_name: nextRow.asset_name,
                asset_code: nextRow.asset_code,
                lokasi: nextRow.lokasi,
              });
            }
          }
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'asset_specs' },
        () => {
          scheduleInvalidate('master_assets_full');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'asset_categories' },
        () => {
          scheduleInvalidate('asset_categories');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'asset_qr_print_logs' },
        () => {
          scheduleInvalidate('qr_print_logs');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'machine_issue_reports' },
        () => {
          scheduleInvalidate('machine_issue_reports');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'users' },
        () => {
          scheduleInvalidate('technicians');
          scheduleInvalidate('eligible_technician_users');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'technicians' },
        () => {
          scheduleInvalidate('master_technicians');
          scheduleInvalidate('technicians');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'sparepart_categories' },
        () => {
          scheduleInvalidate('sparepart_categories');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'uom_units' },
        () => {
          scheduleInvalidate('uom_units');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'vendors' },
        () => {
          scheduleInvalidate('vendors');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tools_master' },
        () => {
          scheduleInvalidate('tools_master');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'app_settings' },
        () => {
          scheduleInvalidate('gudangku_settings');
          scheduleInvalidate('app_settings');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'app_roles' },
        () => {
          scheduleInvalidate('app_roles');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'saved_signatures' },
        () => {
          scheduleInvalidate('saved_signatures');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'audit_logs' },
        () => {
          scheduleInvalidate('audit_logs');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'backup_snapshots' },
        () => {
          scheduleInvalidate('backup_snapshots');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'system_error_logs' },
        () => {
          scheduleInvalidate('system_error_logs');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'monitoring_items' },
        () => {
          scheduleInvalidate('monitoring_items');
          scheduleInvalidate('monitoring_snapshot');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'shift_schedules' },
        () => {
          scheduleInvalidate('shift_schedules');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'shift_extend_overrides' },
        () => {
          scheduleInvalidate('shift_extend_overrides');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'monitoring_logs' },
        () => {
          scheduleInvalidate('monitoring_logs');
          scheduleInvalidate('monitoring_logs_by_date');
          scheduleInvalidate('monitoring_snapshot');
          scheduleInvalidate('monitoring_telemetry_history');
          scheduleInvalidate('energy_baseline_before_date');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'monitoring_log_details' },
        () => {
          scheduleInvalidate('monitoring_logs');
          scheduleInvalidate('monitoring_snapshot');
          scheduleInvalidate('monitoring_telemetry_history');
          scheduleInvalidate('energy_baseline_before_date');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notifications' },
        () => {
          scheduleInvalidate('notifications');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'work_order_parts' },
        () => {
          scheduleInvalidate('work_orders');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'digital_signatures' },
        () => {
          scheduleInvalidate('wo_signatures');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'activity_logs' },
        () => {
          scheduleInvalidate('activity_logs');
          scheduleInvalidate('activity_logs_deleted');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'shift_handovers' },
        () => {
          scheduleInvalidate('shift_handovers');
          scheduleInvalidate('shift_handovers_banners');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'activity_outstandings' },
        () => {
          scheduleInvalidate('activity_outstandings');
          scheduleInvalidate('activity_outstandings_deleted');
          scheduleInvalidate('activity_logs');
          scheduleInvalidate('shift_handovers_banners');
          scheduleInvalidate('technician_kpi_events');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'technician_kpi_events' },
        () => {
          scheduleInvalidate('technician_kpi_events');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'master_buildings' },
        () => {
          void useMasterLocationStore.getState().syncFromServer(queryClient);
          scheduleInvalidate('master_buildings');
          scheduleInvalidate('master_areas');
          scheduleInvalidate('master_rooms');
          scheduleInvalidate('master_assets_full');
          scheduleInvalidate('assets');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'master_areas' },
        () => {
          scheduleInvalidate('master_areas');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'master_rooms' },
        () => {
          void useMasterLocationStore.getState().syncFromServer(queryClient);
          scheduleInvalidate('master_rooms');
          scheduleInvalidate('master_assets_full');
          scheduleInvalidate('assets');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'master_machine_initials' },
        () => {
          scheduleInvalidate('master_machine_initials');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'master_activity_types' },
        () => {
          scheduleInvalidate('master_activity_types');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'pm_plans' },
        () => {
          scheduleInvalidate('pm_plans');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'pm_histories' },
        () => {
          scheduleInvalidate('pm_histories');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'pm_checklist_templates' },
        () => {
          scheduleInvalidate('pm_checklist_templates');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'pm_schedule_revisions' },
        () => {
          scheduleInvalidate('pm_schedule_revisions');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tool_loans' },
        () => {
          scheduleInvalidate('tool_loans');
          scheduleInvalidate('tools_master');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'announcements' },
        () => {
          scheduleInvalidate('announcements');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'lbi_areas' },
        () => {
          scheduleInvalidate('lbi_areas');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'lbi_cad_shapes' },
        () => {
          scheduleInvalidate('lbi_cad_shapes');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'lbi_room_labels' },
        () => {
          scheduleInvalidate('lbi_room_labels');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'lbi_master_specs' },
        () => {
          scheduleInvalidate('lbi_master_specs');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'lbi_layout_items' },
        () => {
          scheduleInvalidate('lbi_items');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'lbi_inspection_reports' },
        () => {
          scheduleInvalidate('lbi_inspections');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'lbi_replacement_history' },
        () => {
          scheduleInvalidate('lbi_replacements');
          scheduleInvalidate('lbi_item_card_history');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'pm_qr_monitors' },
        () => {
          scheduleInvalidate('pm_qr_monitors');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'registered_devices' },
        () => {
          scheduleInvalidate('registered_devices');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'user_allowed_devices' },
        () => {
          scheduleInvalidate('user_allowed_devices');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'shift_active_sessions' },
        () => {
          scheduleInvalidate('shift_active_sessions');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'shift_rules_config' },
        () => {
          scheduleInvalidate('shift_rules_config');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'factory_security_config' },
        () => {
          scheduleInvalidate('factory_security_config');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'device_access_logs' },
        () => {
          scheduleInvalidate('device_access_logs');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'app_roles' },
        () => {
          scheduleInvalidate('app_roles');
          scheduleInvalidate('my_effective_permissions');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'users' },
        () => {
          scheduleInvalidate('my_effective_permissions');
        }
      )
      .subscribe();

    const handleResubscribe = () => {
      const st = String(channel.state || '');
      if (st !== 'joined' && st !== 'joining') {
        setResubscribeNonce((n) => n + 1);
      }
    };
    window.addEventListener(REALTIME_RESUBSCRIBE_EVENT, handleResubscribe);

    return () => {
      window.removeEventListener(REALTIME_RESUBSCRIBE_EVENT, handleResubscribe);
      Object.values(timersRef.current).forEach(clearTimeout);
      timersRef.current = {};
      supabase.removeChannel(channel);
    };
  }, [queryClient, resubscribeNonce]);
}