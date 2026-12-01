import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';

export function useRealtimeSync() {
  const queryClient = useQueryClient();
  const timersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  useEffect(() => {
    const scheduleInvalidate = (key: string) => {
      if (timersRef.current[key]) {
        clearTimeout(timersRef.current[key]);
      }
      timersRef.current[key] = setTimeout(() => {
        queryClient.invalidateQueries({ queryKey: [key] });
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
          scheduleInvalidate('work_orders');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'sparepart_transactions' },
        () => {
          scheduleInvalidate('spareparts');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'work_orders' },
        () => {
          scheduleInvalidate('work_orders');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'master_assets' },
        () => {
          scheduleInvalidate('assets');
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'users' },
        () => {
          scheduleInvalidate('technicians');
        }
      )
      .subscribe();

    return () => {
      Object.values(timersRef.current).forEach(clearTimeout);
      timersRef.current = {};
      supabase.removeChannel(channel);
    };
  }, [queryClient]);
}