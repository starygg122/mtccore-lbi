import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { useTabStore } from '../stores/useTabStore';
import { REALTIME_RESUBSCRIBE_EVENT } from './useRealtimeReconnect';
import {
  normalizeNotificationRow,
  useNotificationStore,
} from '../stores/useNotificationStore';

const NOTIF_FETCH_LIMIT = 60;
const FALLBACK_POLL_INTERVAL_MS = 18_000;

/**
 * Global Realtime Notifications Engine:
 * 1. Channel terisolasi `realtime-notifications` untuk `public.notifications` & `public.machine_issue_reports`
 *    agar tidak pernah ikut gagal jika tabel lain bermasalah.
 * 2. Langsung memperbarui Zustand `useNotificationStore` (termasuk `unreadCount`) + sinkronisasi cache TanStack Query.
 * 3. Pengaman berlapis: refresh JWT Realtime saat token diperbarui, fallback polling 18 detik,
 *    serta refetch otomatis saat window focus / network online / tab kembali aktif.
 */
export function useRealtimeNotifications() {
  const queryClient = useQueryClient();
  const currentUser = useTabStore((s) => s.currentUser);
  const currentUserRef = useRef(currentUser);
  const fetchingRef = useRef(false);
  const [resubscribeNonce, setResubscribeNonce] = useState(0);

  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  useEffect(() => {
    const userId = currentUser?.id;
    if (!userId) {
      useNotificationStore.getState().reset();
      return;
    }

    let cancelled = false;
    let channel: RealtimeChannel | null = null;

    const fetchLatestNotifications = async () => {
      if (cancelled || fetchingRef.current) return;
      const activeUser = currentUserRef.current;
      if (!activeUser) return;

      fetchingRef.current = true;
      try {
        const { data, error } = await supabase
          .from('notifications')
          .select(
            'id, target_audience, judul, pesan, tautan_modul, ref_id, tipe, read_by, created_by, created_at'
          )
          .order('created_at', { ascending: false })
          .limit(NOTIF_FETCH_LIMIT);

        if (error || cancelled) return;

        const normalized = (data || []).map((row) =>
          normalizeNotificationRow(row as Record<string, unknown>)
        );

        useNotificationStore.getState().setNotifications(normalized, activeUser);
        queryClient.setQueryData(['notifications', NOTIF_FETCH_LIMIT], normalized);
      } catch (err) {
        console.warn('[RealtimeNotifications] Fallback fetch gagal:', err);
      } finally {
        fetchingRef.current = false;
      }
    };

    const startRealtimeSubscription = async () => {
      useNotificationStore.getState().setRealtimeStatus('connecting');

      // Pastikan token JWT terbaru terpasang ke koneksi WebSocket Supabase Realtime
      // agar RLS `public.can_view_notification(target_audience)` lolos untuk user login.
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (session?.access_token) {
          supabase.realtime.setAuth(session.access_token);
        }
      } catch (err) {
        console.warn('[RealtimeNotifications] Gagal sinkron auth Realtime:', err);
      }

      if (cancelled) return;

      // Ambil snapshot awal langsung saat login
      void fetchLatestNotifications();

      channel = supabase
        .channel(`realtime-notifications:${userId}`)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'notifications' },
          (payload) => {
            if (cancelled) return;
            const activeUser = currentUserRef.current;
            if (!activeUser) return;

            if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
              const rawNew = payload.new as Record<string, unknown> | null;
              if (rawNew && rawNew.id) {
                const record = normalizeNotificationRow(rawNew);
                useNotificationStore.getState().upsertNotification(record, activeUser);
                queryClient.setQueryData(
                  ['notifications', NOTIF_FETCH_LIMIT],
                  useNotificationStore.getState().notifications
                );
              } else {
                void fetchLatestNotifications();
              }
            } else if (payload.eventType === 'DELETE') {
              const rawOld = payload.old as Record<string, unknown> | null;
              if (rawOld && rawOld.id) {
                useNotificationStore
                  .getState()
                  .removeNotification(String(rawOld.id), activeUser.id);
                queryClient.setQueryData(
                  ['notifications', NOTIF_FETCH_LIMIT],
                  useNotificationStore.getState().notifications
                );
              } else {
                void fetchLatestNotifications();
              }
            }

            // Pastikan tab Pusat Notifikasi (limit 400) juga ikut segar
            void queryClient.invalidateQueries({ queryKey: ['notifications'] });
          }
        )
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'machine_issue_reports' },
          () => {
            if (cancelled) return;
            // Double-safety saat laporan QR baru masuk: langsung tarik notifikasi terbaru & refresh list laporan
            void fetchLatestNotifications();
            void queryClient.invalidateQueries({ queryKey: ['machine_issue_reports'] });
            void queryClient.invalidateQueries({ queryKey: ['notifications'] });
          }
        )
        .subscribe((status, err) => {
          if (cancelled) return;
          if (status === 'SUBSCRIBED') {
            useNotificationStore.getState().setRealtimeStatus('connected');
            // Sinkronisasi ulang sekali setelah SUBSCRIBED agar tidak ada event terlewat selama handshake
            void fetchLatestNotifications();
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            console.warn('[RealtimeNotifications] Channel error/timeout:', status, err);
            useNotificationStore.getState().setRealtimeStatus('error');
            void fetchLatestNotifications();
          }
        });
    };

    void startRealtimeSubscription();

    // Sinkronkan token Realtime saat JWT Auth di-refresh (penting untuk shift 8 jam+)
    const {
      data: { subscription: authSub },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'TOKEN_REFRESHED' && session?.access_token) {
        supabase.realtime.setAuth(session.access_token);
      }
    });

    // Fallback polling ringan (18 detik) sebagai pengaman jika WebSocket sempat putus/idle
    const pollIntervalId = window.setInterval(() => {
      void fetchLatestNotifications();
    }, FALLBACK_POLL_INTERVAL_MS);

    // Refetch instan saat window kembali fokus, jaringan kembali online, atau tab dibuka kembali
    const handleRefetchTrigger = () => {
      void fetchLatestNotifications();
    };
    const handleVisibility = () => {
      if (!document.hidden) {
        void fetchLatestNotifications();
      }
    };
    const handleResubscribe = () => {
      void fetchLatestNotifications();
      if (!channel) {
        setResubscribeNonce((n) => n + 1);
        return;
      }
      const st = String(channel.state || '');
      if (st !== 'joined' && st !== 'joining') {
        setResubscribeNonce((n) => n + 1);
      }
    };

    window.addEventListener('focus', handleRefetchTrigger);
    window.addEventListener('online', handleRefetchTrigger);
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener(REALTIME_RESUBSCRIBE_EVENT, handleResubscribe);

    return () => {
      cancelled = true;
      window.clearInterval(pollIntervalId);
      window.removeEventListener('focus', handleRefetchTrigger);
      window.removeEventListener('online', handleRefetchTrigger);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener(REALTIME_RESUBSCRIBE_EVENT, handleResubscribe);
      authSub.unsubscribe();
      if (channel) {
        void supabase.removeChannel(channel);
      }
    };
  }, [currentUser?.id, currentUser?.role, queryClient, resubscribeNonce]);
}
