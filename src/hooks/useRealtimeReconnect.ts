import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useTabStore, type ModuleKey } from '../stores/useTabStore';

export const REALTIME_RESUBSCRIBE_EVENT = 'mtccore:realtime-resubscribe';
const SLEEP_INACTIVE_THRESHOLD_MS = 30_000;
const HEARTBEAT_CHECK_INTERVAL_MS = 10_000;
const MIN_RECONNECT_COOLDOWN_MS = 1_500;

function resolveModuleQueryKeys(moduleKey?: ModuleKey | null): string[] {
  switch (moduleKey) {
    case 'dashboard':
      return [
        'monitoring_snapshot',
        'monitoring_telemetry_history',
        'work_orders',
        'pm_plans',
        'pm_histories',
        'spareparts',
        'gudang_ro_spending',
      ];
    case 'act_logbook':
    case 'outstanding_activity':
      return ['activity_logs', 'activity_outstandings', 'shift_handovers', 'shift_handovers_banners'];
    case 'wo_list':
    case 'wo_new':
    case 'outstanding_wo':
      return ['work_orders', 'machine_issue_reports', 'wo_signatures'];
    case 'pm_schedule':
    case 'pm_checklist':
      return ['pm_plans', 'pm_histories', 'pm_histories_year', 'pm_schedule_revisions', 'pm_qr_monitors'];
    case 'suhu_input':
    case 'suhu_history':
    case 'suhu_limits':
      return ['monitoring_logs', 'monitoring_logs_by_date', 'monitoring_snapshot', 'monitoring_items'];
    case 'lbi_layout':
    case 'lbi_monitoring':
    case 'lbi_cad':
      return ['lbi_areas', 'lbi_items', 'lbi_inspections', 'lbi_replacements'];
    case 'gdk_summary':
    case 'gdk_purchasing':
      return ['gudang_pr', 'gudang_po', 'gudang_ro', 'gudang_ro_spending'];
    case 'gdk_request':
      return ['gudang_requests'];
    case 'gdk_new_item_pr':
      return ['new_item_purchase_requests'];
    case 'gdk_stock':
    case 'gdk_opname':
    case 'gdk_sparepart':
      return ['spareparts', 'gudang_stock_rekap', 'gudang_tx', 'gudang_reservations', 'gudang_opnames'];
    case 'tool_loans':
    case 'master_tool':
      return ['tool_loans', 'tools_master'];
    case 'notif_center':
      return ['notifications'];
    default:
      return [];
  }
}

/**
 * Global Realtime Auto-Reconnect & Background Wake-Up Sync:
 * - Mendeteksi saat HP/perangkat bangun dari sleep (`visibilitychange` -> `visible` atau gap heartbeat > 30 detik)
 *   maupun saat berpindah jaringan Wi-Fi pabrik (`window` `online`).
 * - Memeriksa seluruh channel `supabase.getChannels()`. Jika socket putus atau ada channel berstatus
 *   bukan `joined`/`joining` (`closed`, `errored`, `timed_out`), memperbarui auth JWT dan memicu
 *   resubscribe bersih tanpa menduplikasi listener.
 * - Memicu background refresh ringan untuk badge PM/Notifikasi/unreadCount, Outstanding aktif,
 *   serta data pada tab yang sedang aktif tanpa perlu F5 manual.
 */
export function useRealtimeReconnect(): void {
  const queryClient = useQueryClient();
  const currentUser = useTabStore((s) => s.currentUser);
  const lastActiveTsRef = useRef<number>(0);
  const hiddenSinceRef = useRef<number | null>(null);
  const lastTriggerTsRef = useRef<number>(0);
  const reconnectingRef = useRef<boolean>(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !currentUser) return;
    lastActiveTsRef.current = Date.now();

    const performWakeUpSync = async (reason: 'visibility' | 'online' | 'heartbeat-gap') => {
      const now = Date.now();
      if (reconnectingRef.current || now - lastTriggerTsRef.current < MIN_RECONNECT_COOLDOWN_MS) {
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return;
      }

      reconnectingRef.current = true;
      lastTriggerTsRef.current = now;

      try {
        // 1. Segarkan token JWT pada koneksi Supabase Realtime
        try {
          const {
            data: { session },
          } = await supabase.auth.getSession();
          if (session?.access_token) {
            supabase.realtime.setAuth(session.access_token);
          }
        } catch {
          // Ignore transient auth check error
        }

        // 2. Cek kesehatan socket & seluruh channel Supabase Realtime
        const channels = supabase.getChannels();
        const socketConnected = supabase.realtime.isConnected();
        const unhealthyChannels = channels.filter((ch) => {
          const st = String(ch.state || '');
          return st !== 'joined' && st !== 'joining';
        });

        if (!socketConnected) {
          try {
            supabase.realtime.connect();
          } catch {
            // Ignore
          }
        }

        if (!socketConnected || unhealthyChannels.length > 0) {
          const unhealthyTopics = unhealthyChannels.map((c) => c.topic);
          // Beri sinyal ke hook pemilik channel agar tear-down & recreate bersih tanpa duplikasi listener
          window.dispatchEvent(
            new CustomEvent(REALTIME_RESUBSCRIBE_EVENT, {
              detail: { reason, topics: unhealthyTopics },
            })
          );
        }

        // 3. Background refresh ringan untuk data kritis (badge PM/Notifikasi, Outstanding, & Tab Aktif)
        const tabState = useTabStore.getState();
        const activeTab = tabState.tabs.find((t) => t.id === tabState.activeTabId);
        const criticalKeys = new Set<string>([
          'notifications',
          'pm_plans',
          'pm_histories',
          'pm_histories_year',
          'pm_schedule_revisions',
          'activity_outstandings',
          'shift_handovers_banners',
          'work_orders',
          'machine_issue_reports',
          'server_wib_time_anchor',
          'shift_active_sessions',
          ...resolveModuleQueryKeys(activeTab?.moduleKey),
        ]);

        criticalKeys.forEach((key) => {
          void queryClient.invalidateQueries({ queryKey: [key] });
        });
      } finally {
        reconnectingRef.current = false;
      }
    };

    const handleVisibilityChange = () => {
      const now = Date.now();
      if (document.visibilityState === 'hidden') {
        hiddenSinceRef.current = now;
        lastActiveTsRef.current = now;
        return;
      }

      if (document.visibilityState === 'visible') {
        const hiddenDuration =
          hiddenSinceRef.current !== null
            ? now - hiddenSinceRef.current
            : now - lastActiveTsRef.current;
        hiddenSinceRef.current = null;
        lastActiveTsRef.current = now;

        const hasDeadChannel = supabase.getChannels().some((ch) => {
          const st = String(ch.state || '');
          return st !== 'joined' && st !== 'joining';
        });

        if (
          hiddenDuration >= SLEEP_INACTIVE_THRESHOLD_MS ||
          !supabase.realtime.isConnected() ||
          hasDeadChannel
        ) {
          void performWakeUpSync('visibility');
        }
      }
    };

    const handleOnline = () => {
      lastActiveTsRef.current = Date.now();
      void performWakeUpSync('online');
    };

    // Heartbeat ringan 10 detik: mendeteksi sleep CPU pada browser HP yang kadang tidak langsung memicu hidden timestamp lama
    const heartbeatTimer = window.setInterval(() => {
      const now = Date.now();
      const elapsed = now - lastActiveTsRef.current;
      lastActiveTsRef.current = now;
      if (
        document.visibilityState === 'visible' &&
        elapsed >= SLEEP_INACTIVE_THRESHOLD_MS
      ) {
        void performWakeUpSync('heartbeat-gap');
      }
    }, HEARTBEAT_CHECK_INTERVAL_MS);

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', handleOnline);

    return () => {
      window.clearInterval(heartbeatTimer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
    };
  }, [currentUser, queryClient]);
}
