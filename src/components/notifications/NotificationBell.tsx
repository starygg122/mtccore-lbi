import React, { useState, useRef, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useTabStore } from '../../stores/useTabStore';
import { useNotificationStore } from '../../stores/useNotificationStore';
import { canAccessModule } from '../../lib/rbac';
import {
  useMarkNotificationsRead,
  isNotificationReadByUser,
  resolveNotificationTargetTab,
  type NotificationRecord,
} from '../../hooks/useSystemAndNotifQueries';
import { FlaticonIcon } from '../ui/FlaticonIcon';

function formatRelativeTime(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return 'Baru saja';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} mnt lalu`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} jam lalu`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days} hari lalu`;
  return new Date(iso).toLocaleDateString('id-ID', { day: '2-digit', month: 'short' });
}

export const NotificationBell: React.FC = () => {
  const currentUser = useTabStore((s) => s.currentUser);
  const openTab = useTabStore((s) => s.openTab);
  const tabs = useTabStore((s) => s.tabs);
  const activeTabId = useTabStore((s) => s.activeTabId);

  const notifications = useNotificationStore((s) => s.notifications);
  const unreadCount = useNotificationStore((s) => s.unreadCount);
  const criticalUnreadCount = useNotificationStore((s) => s.criticalUnreadCount);
  const markReadMut = useMarkNotificationsRead();

  const [open, setOpen] = useState(false);
  const [anchorPos, setAnchorPos] = useState<{ top: number; right: number }>({ top: 48, right: 16 });
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const isNotifTabActive = tabs.some((t) => t.id === 'tab-notif-center' && t.id === activeTabId);
  const canOpenSetting = canAccessModule(currentUser?.role, 'notif_setting');

  const latestItems = useMemo(() => notifications.slice(0, 8), [notifications]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (btnRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const handleToggle = () => {
    if (!open && btnRef.current) {
      const rect = btnRef.current.getBoundingClientRect();
      setAnchorPos({
        top: rect.bottom + 6,
        right: Math.max(12, window.innerWidth - rect.right),
      });
    }
    setOpen((prev) => !prev);
  };

  const handleClickItem = (item: NotificationRecord) => {
    if (!isNotificationReadByUser(item, currentUser?.id)) {
      markReadMut.mutate({ ids: [item.id] });
    }
    const target = resolveNotificationTargetTab(item.tautan_modul);
    if (target.activitySection) {
      useTabStore.getState().setPendingActivitySection({
        view: target.activitySection,
        nonce: Date.now(),
      });
    }
    if (target.woSection) {
      useTabStore.getState().setPendingWoSection({
        view: target.woSection,
        nonce: Date.now(),
      });
    }
    if (target.suhuSection) {
      useTabStore.getState().setPendingSuhuSection({
        view: target.suhuSection,
        nonce: Date.now(),
      });
    }
    openTab(target);
    setOpen(false);
  };

  const popoverNode = open ? (
    <div
      ref={popoverRef}
      style={{ top: `${anchorPos.top}px`, right: `${anchorPos.right}px` }}
      className="fixed z-[90] w-[min(380px,calc(100vw-1.5rem))] bg-white dark:bg-[#182234] rounded-xl border border-slate-200 dark:border-slate-700 shadow-[var(--shadow-luxury-popover)] overflow-hidden text-xs"
    >
      <div className="px-4 py-2.5 bg-slate-50 dark:bg-[#152033] border-b border-slate-200 dark:border-slate-700/70 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <FlaticonIcon name="bell" variant="sr" size="sm" className="text-amber-700 dark:text-[#f59e0b]" />
          <span className="font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">
            Notifikasi MTC
          </span>
          {unreadCount > 0 && (
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold tabular-nums ${
                criticalUnreadCount > 0 ? 'mieruka-pill-kritis' : 'mieruka-pill-waspada'
              }`}
            >
              {unreadCount} baru
            </span>
          )}
        </div>
        {unreadCount > 0 && (
          <button
            type="button"
            disabled={markReadMut.isPending}
            onClick={() => markReadMut.mutate({ markAll: true })}
            className="text-[11px] font-medium text-amber-700 dark:text-amber-300 hover:underline cursor-pointer disabled:opacity-50"
          >
            Tandai dibaca
          </button>
        )}
      </div>

      <div className="max-h-80 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-700/60 lenis-scroller">
        {latestItems.length === 0 ? (
          <div className="py-8 px-4 text-center text-slate-500 dark:text-slate-400">
            <FlaticonIcon name="bell" size="lg" className="mx-auto mb-1.5 opacity-40" />
            <p className="text-xs font-medium">Tidak ada notifikasi</p>
          </div>
        ) : (
          latestItems.map((item) => {
            const isRead = isNotificationReadByUser(item, currentUser?.id);
            const dotColor =
              item.tipe === 'kritis'
                ? 'bg-red-500'
                : item.tipe === 'waspada'
                  ? 'bg-amber-500'
                  : item.tipe === 'sukses'
                    ? 'bg-emerald-500'
                    : 'bg-sky-500';

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleClickItem(item)}
                className={`w-full px-4 py-2.5 text-left flex items-start gap-2.5 transition-colors cursor-pointer ${
                  isRead
                    ? 'bg-transparent hover:bg-slate-50 dark:hover:bg-white/[0.03]'
                    : 'bg-amber-50/50 dark:bg-[#1e293b]/70 hover:bg-amber-50 dark:hover:bg-[#1e293b]'
                }`}
              >
                <span className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${dotColor}`} />
                <div className="flex-1 min-w-0 space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <p
                      className={`text-xs truncate ${
                        isRead
                          ? 'font-medium text-slate-600 dark:text-slate-300'
                          : 'font-semibold text-[#0f172a] dark:text-[#f8fafc]'
                      }`}
                    >
                      {item.judul}
                    </p>
                    <span className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                      {formatRelativeTime(item.created_at)}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#475569] dark:text-slate-400 line-clamp-2 leading-relaxed">
                    {item.pesan}
                  </p>
                </div>
              </button>
            );
          })
        )}
      </div>

      <div className="px-3 py-2 bg-slate-50 dark:bg-[#152033] border-t border-slate-200 dark:border-slate-700/70 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            openTab({
              id: 'tab-notif-center',
              moduleKey: 'notif_center',
              title: 'Pusat Notifikasi',
            });
          }}
          className="flex-1 py-1.5 px-3 rounded-lg bg-white dark:bg-[#0f172a] hover:bg-slate-100 dark:hover:bg-[#1e293b] border border-slate-200 dark:border-slate-700 text-amber-800 dark:text-amber-300 font-medium text-[11px] cursor-pointer text-center"
        >
          Buka Pusat Notifikasi
        </button>
        {canOpenSetting && (
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              openTab({
                id: 'tab-notif-setting',
                moduleKey: 'notif_setting',
                title: 'Setting Notifikasi',
              });
            }}
            title="Setting Notifikasi"
            className="py-1.5 px-2.5 rounded-lg bg-white dark:bg-[#0f172a] hover:bg-slate-100 dark:hover:bg-[#1e293b] border border-slate-200 dark:border-slate-700 text-[#475569] dark:text-slate-300 hover:text-[#0f172a] dark:hover:text-white cursor-pointer inline-flex items-center gap-1 text-[11px]"
          >
            <FlaticonIcon name="settings-sliders" size="xs" />
            <span>Setting</span>
          </button>
        )}
      </div>
    </div>
  ) : null;

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={handleToggle}
        title={unreadCount > 0 ? `Notifikasi (${unreadCount} belum dibaca)` : 'Notifikasi MTC'}
        aria-label="Notifikasi MTC"
        className={`luxury-tactile relative w-8 h-8 rounded-lg border flex items-center justify-center cursor-pointer ${
          isNotifTabActive || open
            ? 'bg-amber-50 dark:bg-[#1e293b] border-amber-400 dark:border-amber-500/45 text-amber-700 dark:text-[#f59e0b]'
            : 'bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700/80 text-slate-600 dark:text-slate-400 hover:border-amber-400/60 hover:text-amber-700 dark:hover:text-amber-300'
        }`}
      >
        <FlaticonIcon
          name="bell"
          variant={isNotifTabActive || open || unreadCount > 0 ? 'sr' : 'rr'}
          size="md"
        />

        {unreadCount > 0 && (
          <span
            className={`absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full text-[9px] font-mono font-semibold tabular-nums flex items-center justify-center border border-white dark:border-[#0b1220] ${
              criticalUnreadCount > 0
                ? 'bg-red-600 text-white'
                : 'bg-[#f59e0b] text-[#0f172a]'
            }`}
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {popoverNode &&
        (typeof document !== 'undefined' ? createPortal(popoverNode, document.body) : popoverNode)}
    </>
  );
};
