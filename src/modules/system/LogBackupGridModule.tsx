import React, { useState } from 'react';
import * as XLSX from 'xlsx';
import { isAdminOrSuper } from '../../lib/rbac';
import { useTabStore } from '../../stores/useTabStore';
import { useWorkOrdersV4, usePmPlans, usePmHistories } from '../../hooks/useMaintenanceQueries';
import { useSparepartTransactions } from '../../hooks/useGudangkuQueries';
import {
  useAuditLogs,
  useExportSystemSnapshot,
  useRecordBackupSnapshot,
  useResolveSystemErrorLog,
  useSystemErrorLogs,
} from '../../hooks/useSystemAndNotifQueries';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { FlaticonIcon, type FlaticonName } from '../../components/ui/FlaticonIcon';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { EmptyState } from '../../components/ui/EmptyState';

type ExportDomain = 'WO' | 'PM' | 'GUDANGKU' | 'USERS_AUDIT';

interface DomainCardDef {
  domain: ExportDomain;
  title: string;
  subtitle: string;
  icon: FlaticonName;
  primaryCount: number;
  secondaryInfo: string;
  targetTab: { id: string; moduleKey: 'wo_list' | 'pm_schedule' | 'gdk_stock' | 'sys_audit'; title: string };
}

export const LogBackupGridModule: React.FC = () => {
  const currentUser = useTabStore((s) => s.currentUser);
  const openTab = useTabStore((s) => s.openTab);
  const isAllowed = isAdminOrSuper(currentUser?.role);

  const { data: wos = [] } = useWorkOrdersV4();
  const { data: pmPlans = [] } = usePmPlans();
  const { data: pmHistories = [] } = usePmHistories();
  const { data: gudangTx = [] } = useSparepartTransactions(500);
  const { data: auditLogs = [] } = useAuditLogs({ archived: false, limit: 500 });
  const { data: errorLogs = [] } = useSystemErrorLogs(100);

  const exportMut = useExportSystemSnapshot();
  const recordSnapMut = useRecordBackupSnapshot();
  const resolveErrMut = useResolveSystemErrorLog();

  const [busyDomain, setBusyDomain] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (!isAllowed) {
    return (
      <div className="p-6">
        <div className="bg-white dark:bg-[#152033] rounded-2xl border border-red-500/35 p-6 text-xs text-red-700 dark:text-red-300 font-medium">
          Akses ditolak. Log &amp; Backup Grid hanya untuk Admin dan Super Admin.
        </div>
      </div>
    );
  }

  const cards: DomainCardDef[] = [
    {
      domain: 'WO',
      title: 'History Work Order',
      subtitle: 'Work orders, pemakaian sparepart WO, dan laporan masalah QR.',
      icon: 'wrench-simple',
      primaryCount: wos.length,
      secondaryInfo: `${wos.filter((w) => w.status === 'Verified').length} Verified · ${wos.filter((w) => w.status !== 'Done' && w.status !== 'Verified' && w.status !== 'Cancelled').length} Aktif`,
      targetTab: { id: 'tab-wo-main', moduleKey: 'wo_list', title: 'Work Order (WO)' },
    },
    {
      domain: 'PM',
      title: 'Log & Backup Preventive PM',
      subtitle: 'Jadwal PM aktif, riwayat eksekusi checksheet & revisi jadwal.',
      icon: 'calendar-check',
      primaryCount: pmHistories.length,
      secondaryInfo: `${pmPlans.filter((p) => p.is_active).length} jadwal aktif`,
      targetTab: { id: 'tab-pm-schedule', moduleKey: 'pm_schedule', title: 'Preventive (PM)' },
    },
    {
      domain: 'GUDANGKU',
      title: 'Log Aktivitas & History Gudangku',
      subtitle: 'Master sparepart, PR, PO, RO, serta pergerakan mutasi stok.',
      icon: 'boxes',
      primaryCount: gudangTx.length,
      secondaryInfo: 'Mutasi stok, PR, PO & RO',
      targetTab: { id: 'tab-gdk-stock', moduleKey: 'gdk_stock', title: 'Inventory & Stok' },
    },
    {
      domain: 'USERS_AUDIT',
      title: 'Log Aktivitas Pengguna',
      subtitle: 'Daftar akun non-password, Audit Log aktif & System Error Logs.',
      icon: 'users',
      primaryCount: auditLogs.length,
      secondaryInfo: `${errorLogs.filter((e) => !e.resolved).length} error sistem belum selesai`,
      targetTab: { id: 'tab-sys-audit', moduleKey: 'sys_audit', title: 'Audit Log' },
    },
  ];

  const handleExportDomain = async (domain: ExportDomain, fmt: 'xlsx' | 'json') => {
    setBusyDomain(`${domain}-${fmt}`);
    setNotice(null);
    try {
      const payload = await exportMut.mutateAsync(domain);
      const stamp = new Date().toISOString().slice(0, 10);
      let fileSize = 0;

      if (fmt === 'json') {
        const text = JSON.stringify(payload, null, 2);
        const blob = new Blob([text], { type: 'application/json' });
        fileSize = blob.size;
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `MTCCore_${domain}_${stamp}.json`;
        a.click();
        URL.revokeObjectURL(url);
      } else {
        const wb = XLSX.utils.book_new();
        for (const [tbl, rows] of Object.entries(payload.tables || {})) {
          const ws = XLSX.utils.json_to_sheet(
            Array.isArray(rows) && rows.length > 0 ? (rows as Record<string, unknown>[]) : [{ info: 'Kosong' }]
          );
          XLSX.utils.book_append_sheet(wb, ws, tbl.slice(0, 31));
        }
        XLSX.writeFile(wb, `MTCCore_${domain}_${stamp}.xlsx`);
        fileSize = JSON.stringify(payload).length;
      }

      await recordSnapMut.mutateAsync({
        notes: `Ekspor domain ${domain} (${fmt.toUpperCase()}) dari Log & Backup Grid`,
        snapshotType: 'DOMAIN_EXPORT',
        domain,
        fileSize,
      });

      setNotice(`Ekspor ${domain} (${fmt.toUpperCase()}) selesai dan tercatat di riwayat backup.`);
    } catch (err: unknown) {
      setNotice(err instanceof Error ? err.message : 'Gagal mengekspor data domain.');
    } finally {
      setBusyDomain(null);
    }
  };

  return (
    <div className="w-full px-4 sm:px-5 py-4 pb-10 space-y-4">
      <div className="rounded-xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 px-4 py-3">
        <h1 className="text-base sm:text-lg font-semibold text-[#0f172a] dark:text-[#f8fafc]">
          Log &amp; Backup
        </h1>
      </div>

      {notice && <div className="px-4 py-2.5 rounded-xl mieruka-pill-normal text-xs">{notice}</div>}

      {/* 4 Grid Kotak Backup & Log */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {cards.map((c) => (
          <div
            key={c.domain}
            className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-5 flex flex-col justify-between gap-4 shadow-[var(--shadow-luxury-card)]"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                  <FlaticonIcon name={c.icon} variant="sr" size="lg" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc]">{c.title}</h2>
                  <p className="text-xs text-[#475569] dark:text-slate-400 mt-0.5">{c.subtitle}</p>
                </div>
              </div>
              <span className="text-2xl font-semibold tabular-nums text-amber-800 dark:text-amber-300 shrink-0">
                {c.primaryCount}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200 dark:border-slate-700/60">
              <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">{c.secondaryInfo}</span>
              <div className="flex flex-wrap items-center gap-1.5">
                <TactileButton
                  variant="gold"
                  icon="file-excel"
                  disabled={busyDomain !== null}
                  onClick={() => void handleExportDomain(c.domain, 'xlsx')}
                  className="px-3 py-1.5 text-[11px]"
                >
                  {busyDomain === `${c.domain}-xlsx` ? 'Ekspor' : 'Excel'}
                </TactileButton>
                <TactileButton
                  variant="secondary"
                  icon="disk"
                  disabled={busyDomain !== null}
                  onClick={() => void handleExportDomain(c.domain, 'json')}
                  className="px-3 py-1.5 text-[11px]"
                >
                  {busyDomain === `${c.domain}-json` ? 'Ekspor' : 'JSON'}
                </TactileButton>
                <TactileButton
                  variant="ghost"
                  icon="arrow-up-right"
                  onClick={() => openTab(c.targetTab)}
                  className="px-2.5 py-1.5 text-[11px]"
                >
                  Buka
                </TactileButton>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* System Error Logs */}
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc]">Log Error Sistem (`system_error_logs`)</h2>
            <p className="text-xs text-[#475569] dark:text-slate-400">
              Catatan kendala runtime atau pengecualian server untuk diagnostik cepat.
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-[#475569] dark:text-slate-400">{errorLogs.length} catatan</span>
        </div>

        {errorLogs.length === 0 ? (
          <EmptyState
            icon="check-circle"
            title="Tidak ada error sistem tercatat"
            description="Sistem berjalan normal tanpa pengecualian yang tercatat di system_error_logs."
          />
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-700/60 rounded-xl border border-slate-200 dark:border-slate-700/60 overflow-hidden">
            {errorLogs.slice(0, 20).map((err) => (
              <div
                key={err.id}
                className="px-4 py-3 bg-slate-100/60 dark:bg-[#1e293b]/60 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-0.5 min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <StatusBadge
                      tone={err.resolved ? 'normal' : err.severity === 'critical' ? 'kritis' : 'waspada'}
                      label={err.resolved ? 'Selesai' : err.severity}
                    />
                    <span className="font-mono text-amber-700 dark:text-amber-300">{err.modul}</span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {new Date(err.occurred_at).toLocaleString('id-ID')}
                    </span>
                  </div>
                  <p className="text-[#0f172a] dark:text-[#f8fafc] truncate">{err.message}</p>
                </div>
                {!err.resolved && (
                  <TactileButton
                    variant="secondary"
                    icon="check"
                    onClick={() => resolveErrMut.mutate(err.id)}
                    className="px-3 py-1 text-[11px]"
                  >
                    Tandai Selesai
                  </TactileButton>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
