import { create } from 'zustand';
import type { CurrentUser } from './useTabStore';
import {
  isNotificationReadByUser,
  type NotificationRecord,
  type NotificationType,
} from '../hooks/useSystemAndNotifQueries';

export type RealtimeConnectionStatus = 'idle' | 'connecting' | 'connected' | 'error';

const MAX_STORE_NOTIFICATIONS = 100;

function parseJsonStringArray(val: unknown): string[] {
  if (Array.isArray(val)) return val.map((v) => String(v));
  if (typeof val === 'string' && val.trim().startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(val);
      if (Array.isArray(parsed)) return parsed.map((v) => String(v));
    } catch {
      // Abaikan jika bukan JSON array valid
    }
  }
  return [];
}

export function normalizeNotificationRow(raw: Record<string, unknown>): NotificationRecord {
  const tipeRaw = typeof raw.tipe === 'string' ? raw.tipe : 'info';
  const tipe: NotificationType =
    tipeRaw === 'waspada' || tipeRaw === 'kritis' || tipeRaw === 'sukses' ? tipeRaw : 'info';

  return {
    id: String(raw.id ?? ''),
    target_audience: parseJsonStringArray(raw.target_audience),
    judul: String(raw.judul ?? ''),
    pesan: String(raw.pesan ?? ''),
    tautan_modul: String(raw.tautan_modul ?? 'dashboard'),
    ref_id: String(raw.ref_id ?? ''),
    tipe,
    read_by: parseJsonStringArray(raw.read_by),
    created_by: raw.created_by ? String(raw.created_by) : null,
    created_at: String(raw.created_at ?? new Date().toISOString()),
  };
}

/**
 * Filter audience sisi client (selaras dengan RPC/RLS `public.can_view_notification`)
 * agar payload Realtime INSERT/UPDATE hanya menambah unreadCount untuk role/user yang berhak.
 */
export function canUserViewNotification(
  notif: Pick<NotificationRecord, 'target_audience'>,
  user: Pick<CurrentUser, 'id' | 'username' | 'role'> | null
): boolean {
  if (!user) return false;
  if (user.role === 'super_admin') return true;

  const audience = notif.target_audience;
  if (!Array.isArray(audience) || audience.length === 0) return true;

  return (
    audience.includes('all') ||
    audience.includes(user.role) ||
    audience.includes(user.id) ||
    audience.includes(user.username)
  );
}

function computeUnreadStats(
  items: NotificationRecord[],
  userId?: string | null
): { unreadCount: number; criticalUnreadCount: number } {
  let unreadCount = 0;
  let criticalUnreadCount = 0;

  for (const n of items) {
    if (!isNotificationReadByUser(n, userId)) {
      unreadCount += 1;
      if (n.tipe === 'kritis') {
        criticalUnreadCount += 1;
      }
    }
  }

  return { unreadCount, criticalUnreadCount };
}

interface NotificationStoreState {
  notifications: NotificationRecord[];
  unreadCount: number;
  criticalUnreadCount: number;
  isLoaded: boolean;
  realtimeStatus: RealtimeConnectionStatus;
  lastSyncedAt: number | null;
  setNotifications: (
    rows: NotificationRecord[],
    user: Pick<CurrentUser, 'id' | 'username' | 'role'> | null
  ) => void;
  upsertNotification: (
    record: NotificationRecord,
    user: Pick<CurrentUser, 'id' | 'username' | 'role'> | null
  ) => void;
  removeNotification: (id: string, userId?: string | null) => void;
  markReadOptimistic: (params: {
    ids?: string[];
    markAll?: boolean;
    userId?: string | null;
  }) => void;
  setRealtimeStatus: (status: RealtimeConnectionStatus) => void;
  reset: () => void;
}

export const useNotificationStore = create<NotificationStoreState>((set) => ({
  notifications: [],
  unreadCount: 0,
  criticalUnreadCount: 0,
  isLoaded: false,
  realtimeStatus: 'idle',
  lastSyncedAt: null,

  setNotifications: (rows, user) => {
    const visible = rows
      .filter((r) => canUserViewNotification(r, user))
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .slice(0, MAX_STORE_NOTIFICATIONS);

    const { unreadCount, criticalUnreadCount } = computeUnreadStats(visible, user?.id);

    set({
      notifications: visible,
      unreadCount,
      criticalUnreadCount,
      isLoaded: true,
      lastSyncedAt: Date.now(),
    });
  },

  upsertNotification: (record, user) => {
    if (!record.id) return;
    set((state) => {
      const allowed = canUserViewNotification(record, user);
      const filtered = state.notifications.filter((n) => n.id !== record.id);
      const nextList = allowed
        ? [record, ...filtered]
            .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
            .slice(0, MAX_STORE_NOTIFICATIONS)
        : filtered;

      const { unreadCount, criticalUnreadCount } = computeUnreadStats(nextList, user?.id);

      return {
        notifications: nextList,
        unreadCount,
        criticalUnreadCount,
        isLoaded: true,
        lastSyncedAt: Date.now(),
      };
    });
  },

  removeNotification: (id, userId) => {
    if (!id) return;
    set((state) => {
      const nextList = state.notifications.filter((n) => n.id !== id);
      const { unreadCount, criticalUnreadCount } = computeUnreadStats(nextList, userId);
      return {
        notifications: nextList,
        unreadCount,
        criticalUnreadCount,
        lastSyncedAt: Date.now(),
      };
    });
  },

  markReadOptimistic: ({ ids, markAll, userId }) => {
    if (!userId) return;
    const idSet = ids && ids.length > 0 ? new Set(ids) : null;

    set((state) => {
      const nextList = state.notifications.map((n) => {
        const shouldMark = Boolean(markAll) || (idSet !== null && idSet.has(n.id));
        if (!shouldMark) return n;
        if (n.read_by.includes(userId)) return n;
        return {
          ...n,
          read_by: [...n.read_by, userId],
        };
      });

      const { unreadCount, criticalUnreadCount } = computeUnreadStats(nextList, userId);

      return {
        notifications: nextList,
        unreadCount,
        criticalUnreadCount,
      };
    });
  },

  setRealtimeStatus: (realtimeStatus) => set({ realtimeStatus }),

  reset: () =>
    set({
      notifications: [],
      unreadCount: 0,
      criticalUnreadCount: 0,
      isLoaded: false,
      realtimeStatus: 'idle',
      lastSyncedAt: null,
    }),
}));
