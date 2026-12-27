import React, { useState } from 'react';
import { isAdminOrSuper } from '../../lib/rbac';
import { useTabStore } from '../../stores/useTabStore';
import {
  useDataHealthCheck,
  useRepairDataHealth,
  type DataHealthIssue,
} from '../../hooks/useSystemAndNotifQueries';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { SkeletonCard } from '../../components/ui/SkeletonShimmer';
import { EmptyState } from '../../components/ui/EmptyState';

export const DataHealthModule: React.FC = () => {
  const currentUser = useTabStore((s) => s.currentUser);
  const isAllowed = isAdminOrSuper(currentUser?.role);

  const { data: report, isLoading, isFetching, refetch } = useDataHealthCheck();
  const repairMut = useRepairDataHealth();

  const [selectedIssue, setSelectedIssue] = useState<DataHealthIssue | null>(null);
  const [repairMsg, setRepairMsg] = useState<string | null>(null);
  const [repairErr, setRepairErr] = useState<string | null>(null);

  if (!isAllowed) {
    return (
      <div className="p-6">
        <div className="bg-white dark:bg-[#152033] rounded-2xl border border-red-500/35 p-6 text-xs text-red-700 dark:text-red-300 font-medium">
          Akses ditolak. Pemindai Kesehatan Data hanya dapat dijalankan oleh Admin dan Super Admin.
        </div>
      </div>
    );
  }

  const handleRunRepair = async (issue: DataHealthIssue) => {
    if (!issue.fix_action) return;
    if (!window.confirm(`Jalankan perbaikan aman untuk "${issue.title}"? Semua perubahan tercatat di Audit Log.`)) {
      return;
    }
    setRepairMsg(null);
    setRepairErr(null);
    try {
      const res = await repairMut.mutateAsync(issue.fix_action);
      setRepairMsg(res.message);
      setSelectedIssue(null);
    } catch (err: unknown) {
      setRepairErr(err instanceof Error ? err.message : 'Gagal menjalankan perbaikan otomatis.');
    }
  };

  return (
    <div className="w-full px-4 sm:px-5 py-4 pb-10 space-y-4">
      <div className="rounded-xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-base sm:text-lg font-semibold text-[#0f172a] dark:text-[#f8fafc]">
            Kesehatan Data
          </h1>
          {report && (
            <p className="text-[11px] text-[#475569] dark:text-slate-400 tabular-nums">
              Terakhir dipindai: {new Date(report.checked_at).toLocaleString('id-ID')} ({report.total_checks} aturan)
            </p>
          )}
        </div>
        <TactileButton
          variant="gold"
          icon="refresh"
          disabled={isFetching}
          onClick={() => void refetch()}
          className="px-3.5 py-1.5 text-xs shrink-0"
        >
          {isFetching ? 'Memindai' : 'Pindai Ulang'}
        </TactileButton>
      </div>

      {repairMsg && <div className="px-4 py-2.5 rounded-xl mieruka-pill-normal text-xs">{repairMsg}</div>}
      {repairErr && <div className="px-4 py-2.5 rounded-xl mieruka-pill-kritis text-xs">{repairErr}</div>}

      {isLoading || !report ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <SkeletonCard lines={2} />
          <SkeletonCard lines={2} />
          <SkeletonCard lines={2} />
          <SkeletonCard lines={2} />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4">
              <p className="text-xs text-[#475569] dark:text-slate-400">Skor Kesehatan Data</p>
              <p
                className={`text-3xl font-semibold tabular-nums mt-1 ${
                  report.health_score >= 90
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : report.health_score >= 70
                    ? 'text-amber-800 dark:text-amber-300'
                    : 'text-red-700 dark:text-red-300'
                }`}
              >
                {report.health_score}%
              </p>
            </div>
            <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4">
              <p className="text-xs text-[#475569] dark:text-slate-400">Pemeriksaan Sehat</p>
              <p className="text-3xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-300 mt-1">
                {report.healthy_checks}/{report.total_checks}
              </p>
            </div>
            <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4">
              <p className="text-xs text-[#475569] dark:text-slate-400">Temuan Waspada</p>
              <p className="text-3xl font-semibold tabular-nums text-amber-800 dark:text-amber-300 mt-1">
                {report.warning_count}
              </p>
            </div>
            <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4">
              <p className="text-xs text-[#475569] dark:text-slate-400">Temuan Kritis</p>
              <p className="text-3xl font-semibold tabular-nums text-red-700 dark:text-red-300 mt-1">
                {report.critical_count}
              </p>
            </div>
          </div>

          {report.issues.length === 0 ? (
            <EmptyState
              icon="check-circle"
              title="Seluruh 10 Pemeriksaan Integritas Lulus 100%"
              description="Tidak ditemukan Work Order yatim, stok minus/reservasi anomali, jadwal PM rusak, titik Layout LBI yatim, maupun pelanggaran RBAC."
            />
          ) : (
            <div className="space-y-3">
              {report.issues.map((issue) => (
                <div
                  key={issue.key}
                  className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 flex flex-col md:flex-row md:items-center justify-between gap-4"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge
                        tone={issue.severity === 'kritis' ? 'kritis' : 'waspada'}
                        label={issue.severity === 'kritis' ? 'Kritis' : 'Waspada'}
                      />
                      <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-[11px] text-amber-700 dark:text-amber-300">
                        {issue.domain}
                      </span>
                      <span className="text-xs font-mono tabular-nums text-[#475569] dark:text-slate-400">
                        {issue.count} record terdampak
                      </span>
                    </div>
                    <h3 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc]">{issue.title}</h3>
                    <p className="text-xs text-[#475569] dark:text-slate-400">{issue.description}</p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <TactileButton
                      variant="secondary"
                      icon="eye"
                      onClick={() => setSelectedIssue(issue)}
                      className="px-3 py-1.5 text-xs"
                    >
                      Lihat Sampel
                    </TactileButton>
                    {issue.fix_action && (
                      <TactileButton
                        variant="gold"
                        icon="wrench-simple"
                        disabled={repairMut.isPending}
                        onClick={() => void handleRunRepair(issue)}
                        className="px-3.5 py-1.5 text-xs"
                      >
                        Perbaiki Aman
                      </TactileButton>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {/* Modal Preview Sampel Anomali */}
      <DraggableModal
        open={Boolean(selectedIssue)}
        onClose={() => setSelectedIssue(null)}
        title={selectedIssue?.title || 'Sampel Anomali'}
        icon="stethoscope"
        size="md"
        footer={
          selectedIssue?.fix_action ? (
            <>
              <TactileButton
                variant="secondary"
                onClick={() => setSelectedIssue(null)}
                className="px-4 py-2 text-xs"
              >
                Tutup
              </TactileButton>
              <TactileButton
                variant="gold"
                icon="wrench-simple"
                disabled={repairMut.isPending}
                onClick={() => void handleRunRepair(selectedIssue)}
                className="px-4 py-2 text-xs"
              >
                Jalankan Perbaikan Aman
              </TactileButton>
            </>
          ) : (
            <TactileButton
              variant="secondary"
              onClick={() => setSelectedIssue(null)}
              className="px-4 py-2 text-xs"
            >
              Tutup
            </TactileButton>
          )
        }
      >
        {selectedIssue && (
          <div className="space-y-4 text-xs">
            <p className="text-[#475569] dark:text-slate-400 leading-relaxed">{selectedIssue.description}</p>
            <div className="space-y-2">
              <p className="font-semibold text-amber-700 dark:text-amber-300">
                Sampel Record (maks. 15 teratas)
              </p>
              <div className="divide-y divide-slate-200 dark:divide-slate-700/60 rounded-xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 overflow-hidden">
                {(selectedIssue.samples || []).map((s, idx) => (
                  <div key={`${s.id}-${idx}`} className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                    <span className="font-mono text-[#0f172a] dark:text-[#f8fafc] truncate">{s.code}</span>
                    <span className="text-[11px] text-[#475569] dark:text-slate-400 shrink-0">{s.info}</span>
                  </div>
                ))}
              </div>
            </div>
            {!selectedIssue.fix_action && (
              <div className="p-3.5 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-[11px] text-[#475569] dark:text-slate-400 flex items-start gap-2">
                <FlaticonIcon name="shield-check" size="sm" className="text-amber-700 dark:text-amber-300 mt-0.5" />
                <span>
                  Temuan ini memerlukan peninjauan manual (misalnya Stock Opname, penugasan WO, atau penghubungan ulang aset) agar tidak menimpa data operasional secara sepihak.
                </span>
              </div>
            )}
          </div>
        )}
      </DraggableModal>
    </div>
  );
};
