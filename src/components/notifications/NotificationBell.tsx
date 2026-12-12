import React, { useState, useRef, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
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
  const { currentUser, openTab, tabs, activeTabId } = useTabStore();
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
        top: rect.bottom + 8,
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

  const popoverNode = (
    <AnimatePresence>
      {open && (
        <motion.div
          ref={popoverRef}
          initial={{ opacity: 0, y: -6, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -6, scale: 0.97 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          style={{
            top: `${anchorPos.top}px`,
            right: `${anchorPos.right}px`,
            transformOrigin: 'top right',
          }}
          className="fixed z-[90] w-[min(380px,calc(100vw-1.5rem))] bg-[#181C26] rounded-2xl border border-white/[0.10] shadow-[var(--shadow-luxury-popover)] overflow-hidden text-xs"
        >
          {/* Header */}
          <div className="px-4 py-3 bg-[#141821] border-b border-white/[0.08] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <FlaticonIcon name="bell" variant="sr" size="sm" className="text-[#E8C670]" />
              <span className="font-semibold text-[#F8FAFC] truncate">Notifikasi MTC</span>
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
                className="luxury-tactile text-[11px] font-medium text-[#E8C670] hover:text-[#F3DC99] cursor-pointer disabled:opacity-50"
              >
                Tandai dibaca
              </button>
            )}
          </div>

          {/* List */}
          <div className="max-h-80 overflow-y-auto divide-y divide-white/[0.06] lenis-scroller">
            {latestItems.length === 0 ? (
              <div className="py-10 px-4 text-center text-[#71717A]">
                <FlaticonIcon name="bell" size="xl" className="mx-auto mb-2 opacity-40" />
                <p className="text-xs font-medium text-[#A1A1AA]">Belum ada notifikasi masuk</p>
              </div>
            ) : (
              latestItems.map((item) => {
                const isRead = isNotificationReadByUser(item, currentUser?.id);
                const dotColor =
                  item.tipe === 'kritis'
                    ? 'bg-red-500'
                    : item.tipe === 'waspada'
                    ? 'bg-amber-400'
                    : item.tipe === 'sukses'
                    ? 'bg-emerald-500'
                    : 'bg-[#D4AF37]';

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleClickItem(item)}
                    className={`w-full px-4 py-3 text-left flex items-start gap-3 transition-colors cursor-pointer ${
                      isRead ? 'bg-transparent hover:bg-white/[0.03]' : 'bg-[#141821]/80 hover:bg-[#141821]'
                    }`}
                  >
                    <span className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${dotColor}`} />
                    <div className="flex-1 min-w-0 space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <p
                          className={`text-xs truncate ${
                            isRead ? 'font-medium text-[#CBD5E1]' : 'font-semibold text-[#F8FAFC]'
                          }`}
                        >
                          {item.judul}
                        </p>
                        <span className="text-[10px] text-[#71717A] tabular-nums shrink-0">
                          {formatRelativeTime(item.created_at)}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#A1A1AA] line-clamp-2 leading-relaxed">
                        {item.pesan}
                      </p>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Footer */}
          <div className="px-3 py-2.5 bg-[#141821] border-t border-white/[0.08] flex items-center justify-between gap-2">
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
              className="luxury-tactile flex-1 py-1.5 px-3 rounded-lg bg-[#0E1117] hover:bg-white/[0.06] border border-white/[0.08] text-[#F3DC99] font-medium text-[11px] cursor-pointer text-center"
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
                title="Setting Notifikasi & TTD Penanda"
                className="luxury-tactile py-1.5 px-2.5 rounded-lg bg-[#0E1117] hover:bg-white/[0.06] border border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC] cursor-pointer inline-flex items-center gap-1 text-[11px]"
              >
                <FlaticonIcon name="settings-sliders" size="xs" />
                <span>Setting</span>
              </button>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={handleToggle}
        title={
          unreadCount > 0
            ? `Pusat Notifikasi (${unreadCount} belum dibaca)`
            : 'Pusat Notifikasi MTC'
        }
        aria-label="Notifikasi MTC"
        className={`luxury-tactile relative w-8 h-8 rounded-lg border flex items-center justify-center cursor-pointer transition-colors ${
          isNotifTabActive || open
            ? 'bg-[#141821] border-[#D4AF37]/45 text-[#E8C670]'
            : 'bg-[#0E1117] border-white/[0.10] text-[#A1A1AA] hover:border-[#D4AF37]/35 hover:text-[#F3DC99]'
        }`}
      >
        <FlaticonIcon
          name="bell"
          variant={isNotifTabActive || open || unreadCount > 0 ? 'sr' : 'rr'}
          size="md"
        />

        {unreadCount > 0 && (
          <span
            className={`absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full text-[9px] font-mono font-semibold tabular-nums flex items-center justify-center border border-[#080A0E] ${
              criticalUnreadCount > 0
                ? 'bg-red-500 text-white'
                : 'bg-[#D4AF37] text-[#0B0D12]'
            }`}
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}

        {/* Pulse halus HANYA saat ada notifikasi Kritis belum dibaca */}
        {criticalUnreadCount > 0 && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -top-1 -right-1 w-4 h-4 rounded-full bg-red-500/60 animate-ping"
          />
        )}
      </button>

      {typeof document !== 'undefined' ? createPortal(popoverNode, document.body) : popoverNode}
    </>
  );
};
