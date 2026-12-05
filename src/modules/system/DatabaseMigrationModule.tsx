import React, { useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { isSuperAdmin } from '../../lib/rbac';
import { useTabStore } from '../../stores/useTabStore';
import { useDataHealthCheck } from '../../hooks/useSystemAndNotifQueries';
import {
  executeLegacyImport,
  inspectLegacyFile,
  type ImportDomainResult,
  type ImportProgressEvent,
  type InspectedLegacyFile,
} from '../../utils/legacyDatabaseImporter';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { SkeletonCard } from '../../components/ui/SkeletonShimmer';

interface Phase7SummaryResponse {
  counts: Record<string, number>;
  rls_audit: {
    tables_without_rls: string[];
    permissive_write_policies: Array<{ tablename: string; policyname: string; cmd: string }>;
  };
  checked_at: string;
}

interface TargetBenchmark {
  key: string;
  label: string;
  target: number;
  group: 'CMMS' | 'Gudangku' | 'Layout & Sistem';
}

const TARGET_BENCHMARKS: TargetBenchmark[] = [
  { key: 'master_assets', label: 'Master Aset Mesin', target: 271, group: 'CMMS' },
  { key: 'technicians', label: 'Master Teknisi', target: 16, group: 'CMMS' },
  { key: 'pm_plans', label: 'PM Plans', target: 271, group: 'CMMS' },
  { key: 'pm_checklist_templates', label: 'PM Checklist', target: 294, group: 'CMMS' },
  { key: 'pm_histories', label: 'PM Histories', target: 703, group: 'CMMS' },
  { key: 'work_orders', label: 'Work Orders', target: 19, group: 'CMMS' },
  { key: 'activity_logs', label: 'Activity Logbook', target: 16, group: 'CMMS' },
  { key: 'monitoring_items', label: 'Titik Suhu & Energi', target: 48, group: 'CMMS' },
  { key: 'master_spareparts', label: 'Master Sparepart', target: 652, group: 'Gudangku' },
  { key: 'vendors', label: 'Master Vendor', target: 51, group: 'Gudangku' },
  { key: 'purchase_request_items', label: 'Baris PR', target: 680, group: 'Gudangku' },
  { key: 'purchase_order_items', label: 'Baris PO', target: 653, group: 'Gudangku' },
  { key: 'receiving_order_items', label: 'Baris RO', target: 343, group: 'Gudangku' },
  { key: 'sparepart_transactions', label: 'Pergerakan Stok', target: 169, group: 'Gudangku' },
  { key: 'lbi_layout_items', label: 'Titik Layout LBI', target: 569, group: 'Layout & Sistem' },
  { key: 'notifications', label: 'Notifikasi', target: 99, group: 'Layout & Sistem' },
  { key: 'audit_logs', label: 'Audit Log', target: 924, group: 'Layout & Sistem' },
];

export const DatabaseMigrationModule: React.FC = () => {
  const currentUser = useTabStore((s) => s.currentUser);
  const isSA = isSuperAdmin(currentUser?.role);
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [inspected, setInspected] = useState<InspectedLegacyFile | null>(null);
  const [selectedDomains, setSelectedDomains] = useState<Set<string>>(new Set());
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<ImportProgressEvent | null>(null);
  const [importResults, setImportResults] = useState<ImportDomainResult[]>([]);
  const [importError, setImportError] = useState<string | null>(null);

  const summaryQuery = useQuery({
    queryKey: ['phase7_migration_summary'],
    enabled: isSA,
    staleTime: 1000 * 30,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('rpc_phase7_migration_summary');
      if (error) throw error;
      return data as Phase7SummaryResponse;
    },
  });

  const healthQuery = useDataHealthCheck();

  const rlsStatus = useMemo(() => {
    const audit = summaryQuery.data?.rls_audit;
    if (!audit) return null;
    const noRls = audit.tables_without_rls?.length || 0;
    const perm = audit.permissive_write_policies?.length || 0;
    return { noRls, perm, passed: noRls === 0 && perm === 0 };
  }, [summaryQuery.data]);

  if (!isSA) {
    return (
      <div className="rounded-2xl bg-[#0E1117] border border-red-500/35 p-6 text-xs text-[#FCA5A5]">
        Akses ditolak. Panel Migrasi &amp; Input Database Fase 7 hanya tersedia untuk Super Admin.
      </div>
    );
  }

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    setInspectError(null);
    setImportError(null);
    setImportResults([]);
    setProgress(null);
    try {
      const res = await inspectLegacyFile(file);
      setInspected(res);
      setSelectedDomains(new Set(res.domains.filter((d) => d.selected).map((d) => d.id)));
    } catch (err: unknown) {
      setInspected(null);
      setInspectError(err instanceof Error ? err.message : 'Gagal membaca file warisan.');
    }
  };

  const toggleDomain = (id: string) => {
    setSelectedDomains((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleRunImport = async () => {
    if (!inspected || selectedDomains.size === 0 || importing) return;
    setImporting(true);
    setImportError(null);
    setImportResults([]);
    try {
      const results = await executeLegacyImport(
        inspected,
        [...selectedDomains],
        (ev) => setProgress(ev)
      );
      setImportResults(results);
      setProgress(null);
      await queryClient.invalidateQueries();
      await summaryQuery.refetch();
    } catch (err: unknown) {
      setImportError(err instanceof Error ? err.message : 'Terjadi kesalahan saat mengimpor data.');
    } finally {
      setImporting(false);
    }
  };

  const counts = summaryQuery.data?.counts || {};

  return (
    <div className="space-y-5">
      {/* Header Panel */}
      <div className="rounded-2xl bg-[#0E1117] border border-white/[0.08] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#E8C670]">
            Fase 7 · Pipeline Migrasi &amp; Input Database Terverifikasi
          </p>
          <h2 className="text-lg font-semibold text-[#F8FAFC] mt-0.5">
            Migrasi Database Warisan ke Supabase
          </h2>
          <p className="text-xs text-[#94A3B8] mt-0.5">
            Impor langsung file Excel (`CMMS MTC Database.xlsx`, `Gudangku - Upd merged CostCo.xlsx`) &amp; JSON denah (`lbi_layout_lighting_db.json`) secara idempoten tanpa duplikasi.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <TactileButton
            variant="obsidian"
            icon="refresh"
            disabled={summaryQuery.isFetching}
            onClick={() => void summaryQuery.refetch()}
            className="px-3.5 py-2 text-xs"
          >
            {summaryQuery.isFetching ? 'Menyegarkan' : 'Segarkan Hitungan'}
          </TactileButton>
          <TactileButton
            variant="gold"
            icon="shield-check"
            disabled={healthQuery.isFetching}
            onClick={() => void healthQuery.refetch()}
            className="px-3.5 py-2 text-xs"
          >
            {healthQuery.isFetching ? 'Memeriksa' : 'Cek Kesehatan Data'}
          </TactileButton>
        </div>
      </div>

      {/* Audit RLS & Live Counts */}
      {summaryQuery.isLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <SkeletonCard lines={3} />
          <SkeletonCard lines={3} />
          <SkeletonCard lines={3} />
        </div>
      ) : summaryQuery.error ? (
        <div className="rounded-2xl bg-[#0E1117] border border-amber-500/35 p-4 text-xs text-[#FCD34D] space-y-1.5">
          <p className="font-semibold">RPC Fase 7 (`rpc_phase7_migration_summary`) belum terpasang di Supabase.</p>
          <p className="text-[#CBD5E1]">
            Jalankan file <code className="px-1.5 py-0.5 rounded bg-[#0B0D12] text-[#E8C670]">supabase/migrations/20261219_phase7_legacy_cleanup_and_indexes.sql</code> di Supabase SQL Editor terlebih dahulu, lalu klik Segarkan Hitungan.
          </p>
        </div>
      ) : (
        <div className="rounded-2xl bg-[#0E1117] border border-white/[0.08] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-[#F8FAFC]">
                Populasi Tabel Live vs Target Warisan
              </h3>
              <p className="text-xs text-[#94A3B8] tabular-nums">
                Terakhir diperiksa:{' '}
                {summaryQuery.data?.checked_at
                  ? new Date(summaryQuery.data.checked_at).toLocaleString('id-ID')
                  : '-'}
              </p>
            </div>
            {rlsStatus && (
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge
                  tone={rlsStatus.noRls === 0 ? 'normal' : 'kritis'}
                  dot
                  label={`Tabel tanpa RLS: ${rlsStatus.noRls}`}
                />
                <StatusBadge
                  tone={rlsStatus.perm === 0 ? 'normal' : 'waspada'}
                  dot
                  label={`Policy Write Permisif: ${rlsStatus.perm}`}
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            {TARGET_BENCHMARKS.map((item) => {
              const live = Number(counts[item.key] ?? 0);
              const pct = item.target > 0 ? Math.min(100, Math.round((live / item.target) * 100)) : 100;
              const isReady = live >= item.target;
              return (
                <div
                  key={item.key}
                  className="rounded-xl bg-[#0B0D12] border border-white/[0.06] p-3 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[10px] font-medium text-[#94A3B8] truncate">
                      {item.group}
                    </span>
                    <span
                      className={`text-[10px] font-semibold tabular-nums ${
                        isReady ? 'text-[#6EE7B7]' : live > 0 ? 'text-[#FCD34D]' : 'text-[#94A3B8]'
                      }`}
                    >
                      {pct}%
                    </span>
                  </div>
                  <p className="text-xs font-medium text-[#F8FAFC] truncate" title={item.label}>
                    {item.label}
                  </p>
                  <p className="text-sm font-semibold text-[#E8C670] tabular-nums">
                    {live.toLocaleString('id-ID')}{' '}
                    <span className="text-[11px] font-normal text-[#64748B]">
                      / {item.target.toLocaleString('id-ID')}
                    </span>
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Impor Langsung File Excel / JSON */}
      <div className="rounded-2xl bg-[#0E1117] border border-white/[0.08] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-[#F8FAFC]">
              Impor Langsung ke Database dari Website
            </h3>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              Pilih salah satu file warisan: <code className="text-[#CBD5E1]">CMMS MTC Database.xlsx</code>,{' '}
              <code className="text-[#CBD5E1]">Gudangku - Upd merged CostCo.xlsx</code>, atau{' '}
              <code className="text-[#CBD5E1]">lbi_layout_lighting_db.json</code>.
            </p>
          </div>
          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.json"
              className="hidden"
              onChange={(e) => void handleFileSelected(e.target.files?.[0])}
            />
            <TactileButton
              variant="obsidian"
              icon="upload"
              disabled={importing}
              onClick={() => fileInputRef.current?.click()}
              className="px-4 py-2 text-xs"
            >
              Pilih File Excel / JSON
            </TactileButton>
          </div>
        </div>

        {inspectError && (
          <div className="rounded-xl mieruka-pill-kritis px-4 py-3 text-xs">{inspectError}</div>
        )}

        {inspected && (
          <div className="rounded-xl bg-[#0B0D12] border border-[#D4AF37]/25 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] pb-3">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-[#D4AF37]/15 border border-[#D4AF37]/30 flex items-center justify-center text-[#E8C670]">
                  <FlaticonIcon name="database" size="sm" />
                </div>
                <div>
                  <p className="text-xs font-semibold text-[#F8FAFC]">{inspected.fileName}</p>
                  <p className="text-[11px] text-[#94A3B8] tabular-nums">
                    {inspected.kindLabel} · {(inspected.fileSizeBytes / 1024).toFixed(1)} KB
                  </p>
                </div>
              </div>
              <StatusBadge tone="normal" dot label="Siap Diimpor (Idempoten)" />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {inspected.domains.map((dom) => {
                const checked = selectedDomains.has(dom.id);
                return (
                  <label
                    key={dom.id}
                    className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${
                      checked
                        ? 'bg-[#141821] border-[#D4AF37]/40'
                        : 'bg-[#0E1117] border-white/[0.06] opacity-75'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={importing}
                      onChange={() => toggleDomain(dom.id)}
                      className="mt-0.5 accent-[#D4AF37]"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#F8FAFC]">{dom.label}</span>
                        <span className="text-[11px] font-semibold text-[#E8C670] tabular-nums shrink-0">
                          {dom.rowCount.toLocaleString('id-ID')} baris
                        </span>
                      </div>
                      <p className="text-[11px] text-[#94A3B8] mt-0.5">{dom.description}</p>
                    </div>
                  </label>
                );
              })}
            </div>

            {progress && (
              <div className="space-y-1.5 rounded-xl bg-[#141821] border border-white/[0.08] p-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#F8FAFC] font-medium">{progress.stepLabel}</span>
                  <span className="text-[#E8C670] font-semibold tabular-nums">
                    {progress.completedSteps + 1} / {progress.totalSteps}
                  </span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-[#07080B] overflow-hidden">
                  <div
                    className="h-full bg-[#D4AF37] transition-[width] duration-200"
                    style={{
                      width: `${Math.round(((progress.completedSteps + 0.5) / progress.totalSteps) * 100)}%`,
                    }}
                  />
                </div>
              </div>
            )}

            {importError && (
              <div className="rounded-xl mieruka-pill-kritis px-4 py-3 text-xs">{importError}</div>
            )}

            {importResults.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-[#6EE7B7]">
                  Impor selesai — seluruh cache workspace telah disegarkan otomatis.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {importResults.map((res) => (
                    <div
                      key={res.domainId}
                      className="rounded-xl bg-[#0E1117] border border-emerald-500/25 px-3 py-2 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#F8FAFC] truncate">{res.label}</p>
                        <p className="text-[11px] text-[#94A3B8] truncate">{res.detail}</p>
                      </div>
                      <span className="text-xs font-semibold text-[#6EE7B7] tabular-nums shrink-0">
                        +{res.insertedOrUpdated.toLocaleString('id-ID')}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-2">
              <TactileButton
                variant="gold"
                icon="check"
                disabled={importing || selectedDomains.size === 0}
                onClick={() => void handleRunImport()}
                className="px-5 py-2 text-xs"
              >
                {importing ? 'Sedang Mengimpor...' : 'Mulai Impor Aman (Idempoten)'}
              </TactileButton>
            </div>
          </div>
        )}
      </div>

      {/* Ringkasan Kesehatan Data Pasca-Impor */}
      {healthQuery.data && (
        <div className="rounded-2xl bg-[#0E1117] border border-white/[0.08] p-5 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-[#F8FAFC]">
                Hasil Pemeriksaan Kesehatan Data Pasca-Impor
              </h3>
              <p className="text-xs text-[#94A3B8] tabular-nums">
                {healthQuery.data.total_checks} aturan diperiksa · Skor Kesehatan:{' '}
                <span className="text-[#E8C670] font-semibold">
                  {healthQuery.data.health_score}%
                </span>
              </p>
            </div>
            <StatusBadge
              tone={
                healthQuery.data.critical_count > 0
                  ? 'kritis'
                  : healthQuery.data.warning_count > 0
                    ? 'waspada'
                    : 'normal'
              }
              dot
              label={`${healthQuery.data.critical_count} Kritis · ${healthQuery.data.warning_count} Waspada`}
            />
          </div>
        </div>
      )}
    </div>
  );
};
