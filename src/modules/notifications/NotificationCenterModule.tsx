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
  const { currentUser, openTab } = useTabStore();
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
                read ? 'bg-white/[0.15]' : 'bg-[#D4AF37]'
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
      render: (n) => (
        <span className="px-2 py-0.5 rounded-md bg-[#141821] border border-white/[0.08] text-[11px] text-[#E4E4E7] whitespace-nowrap">
          {SOURCE_LABELS[classifyNotificationSource(n)]}
        </span>
      ),
    },
    {
      key: 'content',
      header: 'Notifikasi',
      render: (n) => {
        const read = isNotificationReadByUser(n, uid);
        return (
          <div className="space-y-0.5 min-w-60">
            <div className="flex items-center gap-2">
              <p className={`text-xs ${read ? 'font-medium text-[#CBD5E1]' : 'font-semibold text-[#F8FAFC]'}`}>
                {n.judul}
              </p>
              {n.ref_id && (
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/[0.05] text-[#E8C670]">
                  {n.ref_id}
                </span>
              )}
            </div>
            <p className="text-[11px] text-[#A1A1AA] line-clamp-2">{n.pesan}</p>
          </div>
        );
      },
    },
    {
      key: 'time',
      header: 'Waktu',
      width: '150px',
      render: (n) => (
        <span className="text-[11px] text-[#A1A1AA] whitespace-nowrap tabular-nums">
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
                className="luxury-tactile px-2 py-1 rounded-lg bg-[#141821] hover:bg-white/[0.08] border border-white/[0.08] text-[11px] text-[#A1A1AA] hover:text-[#F8FAFC] cursor-pointer"
              >
                <FlaticonIcon name="check" size="xs" />
              </button>
            )}
            <button
              type="button"
              onClick={() => handleOpenNotification(n)}
              className="luxury-tactile px-2.5 py-1 rounded-lg bg-[#141821] hover:border-[#D4AF37]/40 border border-white/[0.10] text-[11px] font-medium text-[#F3DC99] cursor-pointer whitespace-nowrap"
            >
              Buka Modul
            </button>
          </div>
        );
      },
    },
  ];

  return (
    <div className="w-full px-4 sm:px-6 py-5 pb-20">
      <div className="flex flex-col lg:flex-row items-start gap-5">
        <SecondarySidebar
          title="Sumber Notifikasi"
          subtitle="Filter lintas modul"
          items={secItems}
          activeItemId={sourceFilter}
          onSelect={(id) => setSourceFilter(id as NotificationSourceKey)}
          collapsed={secCollapsed}
          onToggleCollapse={() => setSecCollapsed((p) => !p)}
          layoutIdPrefix="notif-center-secbar"
          className="w-full lg:w-auto"
          footer={
            <div className="flex items-center justify-between">
              <span>Realtime Sync</span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-medium mieruka-pill-normal">
                Aktif
              </span>
            </div>
          }
        />

        <div className="flex-1 min-w-0 w-full space-y-4">
          <div className="rounded-2xl bg-[#0E1117] border border-white/[0.08] p-5 shadow-[var(--shadow-luxury-card)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-xs font-medium text-[#E8C670]">Pusat Notifikasi Real-Time</p>
              <h1 className="text-xl font-semibold text-[#F8FAFC]">
                {SOURCE_LABELS[sourceFilter]}
              </h1>
              <p className="text-xs text-[#A1A1AA] tabular-nums">
                {sourceCounts.all.unread} belum dibaca dari {notifications.length} notifikasi terbaru. Klik baris untuk langsung membuka modul terkait.
              </p>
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
                      ? 'bg-[#141821] border-[#D4AF37]/45 text-[#F3DC99]'
                      : 'bg-[#0E1117] border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC]'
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
                className="text-[#71717A] absolute left-3 top-2.5 pointer-events-none"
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
            emptyDescription="Notifikasi baru dari WO, PM, Gudangku, Laporan QR, Suhu, dan Layout LBI akan muncul otomatis secara real-time."
            emptyIcon="bell"
          />
        </div>
      </div>
    </div>
  );
};
