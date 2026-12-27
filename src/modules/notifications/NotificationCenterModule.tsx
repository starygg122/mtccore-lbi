import React, { useMemo, useState } from 'react';
import { useTabStore } from '../../stores/useTabStore';
import {
  useNotifications,
  useMarkNotificationsRead,
  classifyNotificationSource,
  isNotificationReadByUser,
  resolveNotificationTargetTab,
  type NotificationRecord,
  type NotificationSourceKey,
} from '../../hooks/useSystemAndNotifQueries';
import { SecondarySidebar, type SecBarItem } from '../../components/layout/SecondarySidebar';
import { VirtualTable, type VirtualColumn } from '../../components/ui/VirtualTable';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';

const SOURCE_LABELS: Record<NotificationSourceKey, string> = {
  all: 'Semua Sumber',
  wo: 'Work Order',
  pm: 'Preventive PM',
  gudangku: 'Gudangku',
  qr: 'Laporan QR',
  suhu: 'Suhu & Energi',
  lbi: 'Layout LBI',
  activity: 'Activity Shift',
  other: 'Sistem',
};

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const NotificationCenterModule: React.FC = () => {
  const currentUser = useTabStore((s) => s.currentUser);
  const openTab = useTabStore((s) => s.openTab);
  const { data: notifications = [], isLoading, refetch, isFetching } = useNotifications(400);
  const markReadMut = useMarkNotificationsRead();

  const [sourceFilter, setSourceFilter] = useState<NotificationSourceKey>('all');
  const [readFilter, setReadFilter] = useState<'all' | 'unread' | 'kritis'>('all');
  const [search, setSearch] = useState('');
  const [secCollapsed, setSecCollapsed] = useState(false);

  const uid = currentUser?.id;

  const sourceCounts = useMemo(() => {
    const counts: Record<NotificationSourceKey, { total: number; unread: number }> = {
      all: { total: 0, unread: 0 },
      wo: { total: 0, unread: 0 },
      pm: { total: 0, unread: 0 },
      gudangku: { total: 0, unread: 0 },
      qr: { total: 0, unread: 0 },
      suhu: { total: 0, unread: 0 },
      lbi: { total: 0, unread: 0 },
      activity: { total: 0, unread: 0 },
      other: { total: 0, unread: 0 },
    };
    for (const n of notifications) {
      const src = classifyNotificationSource(n);
      const isUnread = !isNotificationReadByUser(n, uid);
      counts.all.total += 1;
      counts[src].total += 1;
      if (isUnread) {
        counts.all.unread += 1;
        counts[src].unread += 1;
      }
    }
    return counts;
  }, [notifications, uid]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return notifications.filter((n) => {
      if (sourceFilter !== 'all' && classifyNotificationSource(n) !== sourceFilter) return false;
      if (readFilter === 'unread' && isNotificationReadByUser(n, uid)) return false;
      if (readFilter === 'kritis' && n.tipe !== 'kritis') return false;
      if (q) {
        const hay = `${n.judul} ${n.pesan} ${n.ref_id} ${n.tautan_modul}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [notifications, sourceFilter, readFilter, search, uid]);

  const secItems: SecBarItem[] = [
    {
      id: 'all',
      label: 'Semua Notifikasi',
      description: `${sourceCounts.all.total} total`,
      icon: 'bell',
      badge: sourceCounts.all.unread > 0 ? sourceCounts.all.unread : undefined,
      badgeTone: sourceCounts.all.unread > 0 ? 'waspada' : 'normal',
    },
    {
      id: 'wo',
      label: 'Work Order',
      description: 'WO baru, approval & close',
      icon: 'wrench-simple',
      badge: sourceCounts.wo.unread > 0 ? sourceCounts.wo.unread : sourceCounts.wo.total || undefined,
      badgeTone: sourceCounts.wo.unread > 0 ? 'waspada' : 'gold',
    },
    {
      id: 'qr',
      label: 'Laporan Masalah QR',
      description: 'Laporan lantai pabrik',
      icon: 'qrcode',
      badge: sourceCounts.qr.unread > 0 ? sourceCounts.qr.unread : sourceCounts.qr.total || undefined,
      badgeTone: sourceCounts.qr.unread > 0 ? 'kritis' : 'gold',
    },
    {
      id: 'pm',
      label: 'Preventive PM',
      description: 'Temuan NG & jadwal PM',
      icon: 'calendar-check',
      badge: sourceCounts.pm.unread > 0 ? sourceCounts.pm.unread : sourceCounts.pm.total || undefined,
      badgeTone: sourceCounts.pm.unread > 0 ? 'waspada' : 'gold',
    },
    {
      id: 'gudangku',
      label: 'Gudangku',
      description: 'PR, PO, RO & permintaan',
      icon: 'boxes',
      badge:
        sourceCounts.gudangku.unread > 0
          ? sourceCounts.gudangku.unread
          : sourceCounts.gudangku.total || undefined,
      badgeTone: sourceCounts.gudangku.unread > 0 ? 'waspada' : 'gold',
    },
    {
      id: 'suhu',
      label: 'Suhu & Energi',
      description: 'Alarm out-of-range',
      icon: 'thermometer-half',
      badge: sourceCounts.suhu.unread > 0 ? sourceCounts.suhu.unread : sourceCounts.suhu.total || undefined,
      badgeTone: sourceCounts.suhu.unread > 0 ? 'kritis' : 'gold',
    },
    {
      id: 'lbi',
      label: 'Layout LBI',
      description: 'Inspeksi & titik rusak',
      icon: 'map-marker',
      badge: sourceCounts.lbi.unread > 0 ? sourceCounts.lbi.unread : sourceCounts.lbi.total || undefined,
      badgeTone: sourceCounts.lbi.unread > 0 ? 'waspada' : 'gold',
    },
    {
      id: 'activity',
      label: 'Activity & Handover',
      description: 'Temporary & serah terima',
      icon: 'memo-pad',
      badge:
        sourceCounts.activity.unread > 0
          ? sourceCounts.activity.unread
          : sourceCounts.activity.total || undefined,
      badgeTone: sourceCounts.activity.unread > 0 ? 'waspada' : 'gold',
    },
  ];

  const handleOpenNotification = (n: NotificationRecord) => {
    if (!isNotificationReadByUser(n, uid)) {
      markReadMut.mutate({ ids: [n.id] });
    }
    const target = resolveNotificationTargetTab(n.tautan_modul);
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
  };

  const columns: VirtualColumn<NotificationRecord>[] = [
    {
      key: 'status',
      header: 'Status',
      width: '108px',
      sortValue: (n) => `${isNotificationReadByUser(n, uid) ? 1 : 0} ${n.tipe}`,
      filterValue: (n) => `${isNotificationReadByUser(n, uid) ? 'dibaca' : 'baru belum dibaca'} ${n.tipe}`,
      render: (n) => {
        const read = isNotificationReadByUser(n, uid);
        const tone =
          n.tipe === 'kritis'
            ? 'kritis'
            : n.tipe === 'waspada'
            ? 'waspada'
            : n.tipe === 'sukses'
            ? 'normal'
            : 'gold';
        return (
          <div className="flex items-center gap-2">
            <span
              title={read ? 'Sudah dibaca' : 'Belum dibaca'}
              className={`w-2 h-2 rounded-full shrink-0 ${
                read ? 'bg-white/[0.15]' : 'bg-[#f59e0b]'
              }`}
            />
            <StatusBadge tone={tone} label={n.tipe} />
          </div>
        );
      },
    },
    {
      key: 'source',
      header: 'Sumber',
      width: '128px',
      sortValue: (n) => SOURCE_LABELS[classifyNotificationSource(n)],
      filterValue: (n) => SOURCE_LABELS[classifyNotificationSource(n)],
      render: (n) => (
        <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-[11px] text-slate-700 dark:text-slate-200 whitespace-nowrap">
          {SOURCE_LABELS[classifyNotificationSource(n)]}
        </span>
      ),
    },
    {
      key: 'content',
      header: 'Notifikasi',
      sortValue: (n) => n.judul || '',
      filterValue: (n) => `${n.judul} ${n.ref_id || ''} ${n.pesan}`,
      render: (n) => {
        const read = isNotificationReadByUser(n, uid);
        return (
          <div className="space-y-0.5 min-w-60">
            <div className="flex items-center gap-2">
              <p className={`text-xs ${read ? 'font-medium text-slate-700 dark:text-slate-300' : 'font-semibold text-[#0f172a] dark:text-[#f8fafc]'}`}>
                {n.judul}
              </p>
              {n.ref_id && (
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100/80 dark:bg-white/[0.05] text-amber-700 dark:text-amber-300">
                  {n.ref_id}
                </span>
              )}
            </div>
            <p className="text-[11px] text-[#475569] dark:text-slate-400 line-clamp-2">{n.pesan}</p>
          </div>
        );
      },
    },
    {
      key: 'time',
      header: 'Waktu',
      width: '150px',
      sortValue: (n) => n.created_at || '',
      filterValue: (n) => `${n.created_at} ${formatDateTime(n.created_at)}`,
      render: (n) => (
        <span className="text-[11px] text-[#475569] dark:text-slate-400 whitespace-nowrap tabular-nums">
          {formatDateTime(n.created_at)}
        </span>
      ),
    },
    {
      key: 'action',
      header: 'Aksi',
      width: '140px',
      align: 'right',
      render: (n) => {
        const read = isNotificationReadByUser(n, uid);
        return (
          <div className="flex items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
            {!read && (
              <button
                type="button"
                title="Tandai dibaca"
                onClick={() => markReadMut.mutate({ ids: [n.id] })}
                className="luxury-tactile px-2 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] hover:bg-slate-100 dark:hover:bg-white/[0.08] border border-slate-200 dark:border-slate-700/60 text-[11px] text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] cursor-pointer"
              >
                <FlaticonIcon name="check" size="xs" />
              </button>
            )}
            <button
              type="button"
              onClick={() => handleOpenNotification(n)}
              className="luxury-tactile px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 border border-slate-200 dark:border-slate-700/60 text-[11px] font-medium text-amber-800 dark:text-amber-300 cursor-pointer whitespace-nowrap"
            >
              Buka Modul
            </button>
          </div>
        );
      },
    },
  ];

  return (
    <div className="w-full px-4 sm:px-5 py-4 pb-10">
      <div className="flex flex-col lg:flex-row items-start gap-4">
        <SecondarySidebar
          title="Notifikasi"
          items={secItems}
          activeItemId={sourceFilter}
          onSelect={(id) => setSourceFilter(id as NotificationSourceKey)}
          collapsed={secCollapsed}
          onToggleCollapse={() => setSecCollapsed((p) => !p)}
        />

        <div className="flex-1 min-w-0 w-full space-y-4">
          <div className="rounded-xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 px-4 py-3 shadow-[var(--shadow-luxury-card)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-baseline gap-2.5 flex-wrap">
              <h1 className="text-base sm:text-lg font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                {SOURCE_LABELS[sourceFilter]}
              </h1>
              <span className="text-xs text-[#475569] dark:text-slate-400 tabular-nums">
                {sourceCounts.all.unread} belum dibaca · {notifications.length} total
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <TactileButton
                variant="secondary"
                icon="refresh"
                disabled={isFetching}
                onClick={() => void refetch()}
                className="px-3 py-2 text-xs"
              >
                Segarkan
              </TactileButton>
              <TactileButton
                variant="gold"
                icon="check-circle"
                disabled={sourceCounts.all.unread === 0 || markReadMut.isPending}
                onClick={() => markReadMut.mutate({ markAll: true })}
                className="px-3.5 py-2 text-xs"
              >
                Tandai Semua Dibaca
              </TactileButton>
            </div>
          </div>

          {/* Filter Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-1.5">
              {(
                [
                  { id: 'all', label: 'Semua' },
                  { id: 'unread', label: `Belum dibaca (${sourceCounts.all.unread})` },
                  { id: 'kritis', label: 'Hanya Kritis' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setReadFilter(f.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                    readFilter === f.id
                      ? 'bg-slate-100 dark:bg-[#1e293b] border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                      : 'bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-72">
              <FlaticonIcon
                name="search"
                size="sm"
                className="text-slate-500 dark:text-slate-400 absolute left-3 top-2.5 pointer-events-none"
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari judul, pesan, atau kode referensi"
                className="luxury-input w-full pl-9 pr-3 py-2 rounded-xl text-xs"
              />
            </div>
          </div>

          <VirtualTable
            data={filtered}
            columns={columns}
            getRowKey={(n) => n.id}
            isLoading={isLoading}
            estimateRowHeight={62}
            maxHeightClass="max-h-[600px]"
            onRowClick={handleOpenNotification}
            emptyTitle="Tidak ada notifikasi"
            emptyDescription="Belum ada notifikasi"
            emptyIcon="bell"
          />
        </div>
      </div>
    </div>
  );
};
