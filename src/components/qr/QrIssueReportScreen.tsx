import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { withUploadGuard } from '../../stores/useUploadGuardStore';
import { FlaticonIcon } from '../ui/FlaticonIcon';
import { TactileButton } from '../ui/MotionPrimitives';
import { SignatureCanvas, SignatureUploadResult } from '../ui/SignatureCanvas';
import { SkeletonBlock } from '../ui/SkeletonShimmer';
import { QrScannerModal } from './QrScannerModal';
import { SearchableSelect } from '../ui/SearchableSelect';
import { LocalDraftBadge } from '../ui/LocalDraftBadge';
import { useLocalDraftSync } from '../../hooks/useLocalDraft';

type MachineCardTab = 'spek' | 'aktifitas' | 'riwayat_pm' | 'lapor';
type ActivityFilterKey = 'all' | 'kerusakan' | 'work_order' | 'pm' | 'logbook';

interface PublicMachineAsset {
  id: string;
  asset_code: string;
  system_code: string;
  asset_name: string;
  facility: string;
  lokasi: string;
  gedung_area: string;
  divisi: string;
  category: string;
  status: string;
  area_proses: string;
  id_equipment: string;
  ikut_pm: boolean;
  catatan_pm: string;
  room_code: string;
  room_name: string;
  physical_position: string;
}

interface PublicMachineSpec {
  kritikalitas?: string;
  merk?: string;
  model?: string;
  no_seri?: string;
  tahun?: string;
  kapasitas?: string;
  daya?: string;
  tegangan?: string;
  vendor?: string;
  tgl_instalasi?: string | null;
  manual_url?: string;
  spek_lain?: string;
  catatan?: string;
  komponen_utama?: string;
  foto_url?: string;
}

interface PublicMachineMetrics {
  active_jobs: number;
  active_wo_count: number;
  active_report_count: number;
  issues_30d: number;
  avg_repair_minutes: number | null;
  downtime_month_minutes: number;
}

interface PublicPmPlanItem {
  id: string;
  plan_code: string;
  frekuensi: string;
  hari_pelaksanaan: string;
  catatan: string;
}

interface PublicPmSummary {
  total_count: number;
  normal_count: number;
  ng_count: number;
  last_pm_date: string | null;
  active_plans: PublicPmPlanItem[];
}

interface PublicPmHistoryItem {
  id: string;
  history_code: string;
  tanggal: string;
  shift: number;
  frekuensi: string;
  hasil: string;
  teknisi: string;
  catatan: string;
  no_wo: string;
}

interface PublicActivityItem {
  id: string;
  category: 'kerusakan' | 'work_order' | 'pm' | 'logbook';
  category_label: string;
  code: string;
  title: string;
  notes: string;
  status: string;
  date: string;
  time: string;
  actor: string;
  duration_minutes: number | null;
}

interface PublicMachineCardPayload {
  found: boolean;
  error?: string;
  synced_at?: string;
  asset?: PublicMachineAsset;
  spec?: PublicMachineSpec;
  metrics?: PublicMachineMetrics;
  pm_summary?: PublicPmSummary;
  pm_histories?: PublicPmHistoryItem[];
  activities?: PublicActivityItem[];
}

interface QrIssueReportScreenProps {
  initialMachineCode?: string;
  defaultReporterName?: string;
  isAuthenticated?: boolean;
  onExitToApp?: () => void;
  onSubmitted?: (reportCode: string) => void;
  embedded?: boolean;
}

const DEPARTEMEN_OPTIONS = ['Produksi', 'Warehouse', 'QC', 'Maintenance', 'Lainnya'] as const;

const STATUS_MESIN_OPTIONS = [
  {
    value: 'Berhenti' as const,
    label: 'Berhenti Total',
    desc: 'Mesin mati / stop produksi segera ditangani',
    tone: 'kritis' as const,
  },
  {
    value: 'Beroperasi dengan Kendala' as const,
    label: 'Jalan dengan Kendala',
    desc: 'Mesin masih beroperasi namun ada bunyi/error/kebocoran',
    tone: 'waspada' as const,
  },
  {
    value: 'Rusak' as const,
    label: 'Rusak / Butuh Perbaikan',
    desc: 'Komponen rusak dan memerlukan tindakan teknisi',
    tone: 'kritis' as const,
  },
];

const ACTIVITY_FILTERS: { key: ActivityFilterKey; label: string }[] = [
  { key: 'all', label: 'Semua' },
  { key: 'kerusakan', label: 'Kerusakan' },
  { key: 'work_order', label: 'Work Order' },
  { key: 'pm', label: 'PM' },
  { key: 'logbook', label: 'Logbook' },
];

const SHORT_MONTHS_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

function formatDateId(isoDate?: string | null): string {
  if (!isoDate) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim());
  if (!match) return isoDate;
  const [, yyyy, mm, dd] = match;
  const monthIdx = Number(mm) - 1;
  const monthName = SHORT_MONTHS_ID[monthIdx] || mm;
  return `${Number(dd)} ${monthName} ${yyyy}`;
}

function formatDurationMinutes(minutes: number | null | undefined, dashIfNull = true): string {
  if (minutes === null || minutes === undefined) return dashIfNull ? '—' : '0 m';
  const safe = Math.max(0, Math.round(minutes));
  if (safe === 0) return '0 m';
  if (safe < 60) return `${safe} m`;
  const hours = Math.floor(safe / 60);
  const rem = safe % 60;
  return rem === 0 ? `${hours} j` : `${hours} j ${rem} m`;
}

function getSafeExternalUrl(raw?: string | null): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function getMachineStatusAppearance(status?: string): {
  label: string;
  dotClass: string;
  badgeClass: string;
} {
  const norm = (status || '').trim().toLowerCase();
  if (norm === 'breakdown' || norm === 'rusak') {
    return {
      label: status || 'Breakdown',
      dotClass: 'bg-rose-400 ring-rose-500/25',
      badgeClass: 'bg-rose-50 dark:bg-rose-500/15 border-rose-500/35 text-rose-700 dark:text-rose-300',
    };
  }
  if (norm === 'maintenance' || norm === 'standby') {
    return {
      label: status || 'Maintenance',
      dotClass: 'bg-amber-400 ring-amber-500/25',
      badgeClass: 'bg-amber-50 dark:bg-amber-500/15 border-amber-500/35 text-amber-800 dark:text-amber-300',
    };
  }
  return {
    label: norm === 'operasional' || norm === 'active' || !norm ? 'Aktif' : status || 'Aktif',
    dotClass: 'bg-emerald-400 ring-emerald-500/25',
    badgeClass: 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/35 text-emerald-700 dark:text-emerald-300',
  };
}

function getCategoryBadgeClass(category: PublicActivityItem['category']): string {
  switch (category) {
    case 'kerusakan':
      return 'bg-rose-50 dark:bg-rose-500/15 border-rose-500/35 text-rose-700 dark:text-rose-300';
    case 'work_order':
      return 'bg-amber-50 dark:bg-amber-500/15 border-amber-500/35 text-amber-800 dark:text-amber-300';
    case 'pm':
      return 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/35 text-emerald-700 dark:text-emerald-300';
    case 'logbook':
      return 'bg-sky-50 dark:bg-sky-500/15 border-sky-500/35 text-sky-700 dark:text-sky-300';
  }
}

function getStatusPillClass(status: string): string {
  const s = (status || '').trim().toLowerCase();
  if (
    s === 'done' ||
    s === 'verified' ||
    s === 'selesai' ||
    s === 'normal' ||
    s === 'ditutup'
  ) {
    return 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/35 text-emerald-700 dark:text-emerald-300';
  }
  if (
    s.includes('ng') ||
    s.includes('rusak') ||
    s.includes('berhenti') ||
    s.includes('cancelled')
  ) {
    return 'bg-rose-50 dark:bg-rose-500/15 border-rose-500/35 text-rose-700 dark:text-rose-300';
  }
  return 'bg-amber-50 dark:bg-amber-500/15 border-amber-500/35 text-amber-800 dark:text-amber-300';
}

function readInitialTabFromUrl(): MachineCardTab {
  if (typeof window === 'undefined') return 'spek';
  const params = new URLSearchParams(window.location.search);
  const tab = (params.get('tab') || '').toLowerCase();
  if (tab === 'spek' || tab === 'aktifitas' || tab === 'riwayat_pm' || tab === 'lapor') {
    return tab;
  }
  return 'spek';
}

export const QrIssueReportScreen: React.FC<QrIssueReportScreenProps> = ({
  initialMachineCode = '',
  defaultReporterName = '',
  isAuthenticated = false,
  onExitToApp,
  onSubmitted,
  embedded = false,
}) => {
  const [scannedMachineCode, setScannedMachineCode] = useState('');
  const lockedMachineCode = scannedMachineCode || initialMachineCode.trim();
  const [cardData, setCardData] = useState<PublicMachineCardPayload | null>(null);
  const [loadingCard, setLoadingCard] = useState(Boolean(lockedMachineCode));
  const [syncingCard, setSyncingCard] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<MachineCardTab>(() => readInitialTabFromUrl());
  const [activityFilter, setActivityFilter] = useState<ActivityFilterKey>('all');

  // Form Lapor states
  const [namaPelaporInput, setNamaPelaporInput] = useState<string | null>(null);
  const namaPelapor = namaPelaporInput ?? defaultReporterName;
  const [departemen, setDepartemen] = useState<(typeof DEPARTEMEN_OPTIONS)[number]>('Produksi');
  const [statusMesin, setStatusMesin] = useState<
    'Berhenti' | 'Beroperasi dengan Kendala' | 'Rusak'
  >('Beroperasi dengan Kendala');
  const [deskripsi, setDeskripsi] = useState('');
  const [honeypot, setHoneypot] = useState('');
  const [signatureResult, setSignatureResult] = useState<SignatureUploadResult | null>(null);

  const qrDraftData = useMemo(
    () => ({
      namaPelaporInput,
      departemen,
      statusMesin,
      deskripsi,
      signatureResult,
    }),
    [namaPelaporInput, departemen, statusMesin, deskripsi, signatureResult]
  );

  const qrDraft = useLocalDraftSync({
    formKey: 'qr_issue_report',
    contextId: lockedMachineCode || 'new',
    data: qrDraftData,
    enabled: Boolean(lockedMachineCode),
    useIndexedDb: true,
    isDirty: (d) => Boolean(d.deskripsi.trim() || d.signatureResult || d.namaPelaporInput?.trim()),
    onRestore: (d) => {
      if (!d || typeof d !== 'object') return;
      if (typeof d.namaPelaporInput === 'string') setNamaPelaporInput(d.namaPelaporInput);
      if (d.departemen && DEPARTEMEN_OPTIONS.includes(d.departemen)) setDepartemen(d.departemen);
      if (
        d.statusMesin === 'Berhenti' ||
        d.statusMesin === 'Beroperasi dengan Kendala' ||
        d.statusMesin === 'Rusak'
      ) {
        setStatusMesin(d.statusMesin);
      }
      if (typeof d.deskripsi === 'string') setDeskripsi(d.deskripsi);
      if (d.signatureResult) setSignatureResult(d.signatureResult);
    },
  });

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submittedReceipt, setSubmittedReceipt] = useState<{
    report_code: string;
    asset_code: string;
    asset_name: string;
    status_mesin: string;
  } | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);

  const fetchMachineCard = useCallback(async (code: string, isBackgroundRefresh = false) => {
    const clean = code.trim();
    if (!clean) {
      setCardData(null);
      setLookupError(null);
      return;
    }

    if (isBackgroundRefresh) {
      setSyncingCard(true);
    } else {
      setLoadingCard(true);
    }
    setLookupError(null);

    try {
      const { data, error } = await supabase.rpc('rpc_get_public_machine_card', {
        p_asset_code: clean,
      });
      if (error) throw error;
      const payload = data as PublicMachineCardPayload | null;
      if (!payload || !payload.found || !payload.asset) {
        setCardData(null);
        setLookupError(
          payload?.error || `Mesin dengan kode "${clean}" tidak ditemukan atau berstatus Disposed.`
        );
      } else {
        setCardData(payload);
      }
    } catch (err: unknown) {
      if (!isBackgroundRefresh) {
        setCardData(null);
      }
      setLookupError(err instanceof Error ? err.message : 'Gagal memuat data Kartu Mesin.');
    } finally {
      setLoadingCard(false);
      setSyncingCard(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const code = lockedMachineCode.trim();
    if (!code) return () => { active = false; };

    void Promise.resolve().then(async () => {
      if (!active) return;
      await fetchMachineCard(code, false);
    });

    return () => {
      active = false;
    };
  }, [lockedMachineCode, fetchMachineCard]);

  const asset = cardData?.asset || null;

  // Realtime auto-sync: jika data induk mesin di Master Mesin berubah (rename/edit),
  // Kartu Mesin & judul tab browser otomatis sinkron via immutable asset.id tanpa F5.
  useEffect(() => {
    const assetId = asset?.id;
    if (!assetId) return;
    const channel = supabase
      .channel(`qr-machine-card-${assetId}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'master_assets', filter: `id=eq.${assetId}` },
        () => {
          void fetchMachineCard(assetId, true);
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [asset?.id, fetchMachineCard]);

  const spec = cardData?.spec || {};
  const metrics: PublicMachineMetrics = cardData?.metrics || {
    active_jobs: 0,
    active_wo_count: 0,
    active_report_count: 0,
    issues_30d: 0,
    avg_repair_minutes: null,
    downtime_month_minutes: 0,
  };
  const pmSummary: PublicPmSummary = cardData?.pm_summary || {
    total_count: 0,
    normal_count: 0,
    ng_count: 0,
    last_pm_date: null,
    active_plans: [],
  };
  const pmHistories = useMemo(() => cardData?.pm_histories || [], [cardData?.pm_histories]);
  const activities = useMemo(() => cardData?.activities || [], [cardData?.activities]);

  // Update browser document title on standalone page
  useEffect(() => {
    if (embedded || typeof document === 'undefined') return;
    const prevTitle = document.title;
    document.title = asset
      ? `Kartu Mesin — ${asset.asset_name} (${asset.asset_code}) | CMMS MTC`
      : 'Kartu Mesin | CMMS MTC';
    return () => {
      document.title = prevTitle;
    };
  }, [asset, embedded]);

  const filteredActivities = useMemo(() => {
    if (activityFilter === 'all') return activities;
    return activities.filter((item) => item.category === activityFilter);
  }, [activities, activityFilter]);

  const activityCounts = useMemo(() => {
    const counts: Record<ActivityFilterKey, number> = {
      all: activities.length,
      kerusakan: 0,
      work_order: 0,
      pm: 0,
      logbook: 0,
    };
    for (const item of activities) {
      counts[item.category] += 1;
    }
    return counts;
  }, [activities]);

  const locationLine = useMemo(() => {
    if (!asset) return '';
    const parts: string[] = [];
    if (asset.gedung_area) parts.push(asset.gedung_area);
    else if (asset.lokasi) parts.push(asset.lokasi);

    const roomLabel =
      asset.room_code && asset.room_code !== 'RM00'
        ? asset.room_name
          ? `${asset.room_code} · ${asset.room_name}`
          : asset.room_code
        : asset.room_name || asset.area_proses || '';

    if (roomLabel) parts.push(roomLabel);
    if (asset.physical_position) parts.push(asset.physical_position);
    return parts.join(' · ');
  }, [asset]);

  const machineStatusUi = getMachineStatusAppearance(asset?.status);
  const safeManualUrl = getSafeExternalUrl(spec.manual_url);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (!asset) {
      setSubmitError('Identitas mesin belum terverifikasi dari QR.');
      return;
    }
    if (namaPelapor.trim().length < 2) {
      setSubmitError('Nama pelapor wajib diisi minimal 2 karakter.');
      return;
    }
    if (deskripsi.trim().length < 5) {
      setSubmitError('Deskripsi kendala wajib diisi minimal 5 karakter.');
      return;
    }
    if (!signatureResult) {
      setSubmitError('Goreskan dan klik "Simpan Tanda Tangan" pelapor terlebih dahulu.');
      return;
    }

    setSubmitting(true);
    try {
      const data = await withUploadGuard(async () => {
        const { data: rpcData, error } = await supabase.rpc('rpc_submit_qr_issue_report', {
          p_asset_id: asset.id,
          p_asset_code: asset.asset_code,
          p_nama_pelapor: namaPelapor.trim(),
          p_departemen: departemen,
          p_status_mesin: statusMesin,
          p_deskripsi: deskripsi.trim(),
          p_ttd_storage_path: signatureResult.storagePath || '',
          p_ttd_data_url: signatureResult.storagePath ? '' : signatureResult.dataUrl,
          p_honeypot: honeypot,
        });

        if (error) throw error;
        return rpcData;
      });

      const receipt = data as {
        report_code: string;
        asset_code: string;
        asset_name: string;
        status_mesin: string;
      };
      qrDraft.clearDraft();
      setSubmittedReceipt(receipt);
      onSubmitted?.(receipt.report_code);
      if (lockedMachineCode) {
        void fetchMachineCard(lockedMachineCode, true);
      }
    } catch (err: unknown) {
      setSubmitError(err instanceof Error ? err.message : 'Gagal mengirim laporan masalah.');
    } finally {
      setSubmitting(false);
    }
  };

  const resetFormForAnother = () => {
    setSubmittedReceipt(null);
    setDeskripsi('');
    setSignatureResult(null);
    setSubmitError(null);
  };

  const tabItems: { key: MachineCardTab; title: string; subtitle: string }[] = [
    { key: 'spek', title: 'Spek', subtitle: 'data mesin' },
    { key: 'aktifitas', title: 'Aktifitas', subtitle: 'semua riwayat' },
    { key: 'riwayat_pm', title: 'Riwayat PM', subtitle: 'khusus PM' },
    { key: 'lapor', title: 'Lapor', subtitle: 'ada masalah' },
  ];

  const mainContent = (
    <div className="space-y-3.5">
      {/* Top Bar Header — CMMS MTC | Kartu Mesin */}
      <header className="flex items-center justify-between gap-3 py-1 px-0.5 border-b border-slate-200 dark:border-slate-800/80 pb-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-slate-50 dark:bg-[#0f172a] border border-amber-500/35 flex items-center justify-center shrink-0 shadow-sm">
            <img
              src="/favicon.svg"
              alt="CMMS MTC"
              className="w-5 h-5 object-contain"
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).style.display = 'none';
              }}
            />
          </div>
          <span className="text-base font-bold tracking-tight text-[#0f172a] dark:text-slate-100 truncate">
            CMMS MTC
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <h1 className="text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-400">Kartu Mesin</h1>
          {embedded && onExitToApp && (
            <button
              type="button"
              onClick={onExitToApp}
              aria-label="Tutup Kartu Mesin"
              className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-[#475569] dark:text-slate-300 hover:text-[#0f172a] dark:hover:text-white flex items-center justify-center cursor-pointer"
            >
              <FlaticonIcon name="cross-small" size="sm" />
            </button>
          )}
        </div>
      </header>

      {/* Loading State */}
      {loadingCard ? (
        <div className="space-y-3">
          <div className="bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/70 rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-2 flex-1">
                <SkeletonBlock className="h-3 w-24" />
                <SkeletonBlock className="h-5 w-48" />
                <SkeletonBlock className="h-3 w-40" />
              </div>
              <SkeletonBlock className="h-6 w-28 rounded-full" />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <SkeletonBlock className="h-18 rounded-xl" />
              <SkeletonBlock className="h-18 rounded-xl" />
              <SkeletonBlock className="h-18 rounded-xl" />
              <SkeletonBlock className="h-18 rounded-xl" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <SkeletonBlock className="h-14 rounded-xl" />
            <SkeletonBlock className="h-14 rounded-xl" />
            <SkeletonBlock className="h-14 rounded-xl" />
            <SkeletonBlock className="h-14 rounded-xl" />
          </div>
        </div>
      ) : !asset ? (
        /* Error atau Belum Ada Kode Mesin dari QR */
        <div className="bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/70 rounded-2xl p-6 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-amber-50 dark:bg-amber-500/15 border border-amber-500/35 text-amber-800 dark:text-amber-300 mx-auto flex items-center justify-center">
            <FlaticonIcon name="qrcode" variant="rr" size="xl" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-[#0f172a] dark:text-slate-100">
              {lockedMachineCode ? 'Mesin Tidak Ditemukan' : 'Pindai QR pada Mesin'}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 max-w-sm mx-auto leading-relaxed">
              {lookupError ||
                'Halaman Kartu Mesin terkunci otomatis sesuai label QR mesin yang dipindai. Pindai kode QR pada unit mesin untuk membuka identitas, spesifikasi, riwayat, dan form laporan.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <TactileButton
              variant="gold"
              onClick={() => setScannerOpen(true)}
              icon="barcode-read"
              className="px-4 py-2.5 text-xs font-bold"
            >
              Scan QR Mesin
            </TactileButton>
            {onExitToApp && (
              <TactileButton
                variant="secondary"
                onClick={onExitToApp}
                icon="arrow-left"
                className="px-4 py-2.5 text-xs"
              >
                {isAuthenticated ? 'Kembali' : 'Login MTC'}
              </TactileButton>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* 1. Kartu Identitas Mesin Terkunci + 4 Metrik Ringkasan 2x2 */}
          <section className="bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/70 rounded-2xl p-4 sm:p-5 space-y-4 shadow-lg shadow-black/25">
            {/* Baris Identitas Atas */}
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex items-start gap-3 min-w-0">
                <span
                  aria-label={`Status ${machineStatusUi.label}`}
                  className={`mt-1 w-3.5 h-3.5 rounded-full ring-4 shrink-0 ${machineStatusUi.dotClass}`}
                />
                <div className="min-w-0">
                  <p className="text-xs font-mono text-slate-600 dark:text-slate-400 break-all leading-snug">
                    {asset.asset_code}
                  </p>
                  <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-50 leading-snug mt-0.5 break-words">
                    {asset.asset_name}
                  </h2>
                  {locationLine && (
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">{locationLine}</p>
                  )}
                </div>
              </div>

              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-500/35 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold shrink-0 whitespace-nowrap">
                <FlaticonIcon name="check-circle" variant="sr" size="xs" />
                Mesin Terverifikasi
              </span>
            </div>

            {/* Baris Status Badges + Indikator Tersinkron */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={`inline-flex items-center px-2.5 py-0.5 rounded-full border text-[11px] font-semibold ${machineStatusUi.badgeClass}`}
                >
                  {machineStatusUi.label}
                </span>
                <span
                  className={`inline-flex items-center px-2.5 py-0.5 rounded-full border text-[11px] font-medium ${
                    metrics.active_jobs === 0
                      ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                      : 'bg-amber-50 dark:bg-amber-500/15 border-amber-500/35 text-amber-800 dark:text-amber-300'
                  }`}
                >
                  {metrics.active_jobs === 0
                    ? 'Normal, tidak ada pekerjaan aktif'
                    : `${metrics.active_jobs} pekerjaan aktif berjalan`}
                </span>
              </div>

              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-400">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    syncingCard ? 'bg-amber-500' : 'bg-emerald-500'
                  }`}
                />
                {syncingCard ? 'Menyinkronkan...' : 'Tersinkron'}
              </span>
            </div>

            {/* 4 Kartu Metrik Ringkasan (Grid 2x2) */}
            <div className="grid grid-cols-2 gap-2.5">
              <div className="bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/70 rounded-xl p-3 sm:p-3.5">
                <p
                  className={`text-lg sm:text-xl font-bold tabular-nums leading-tight ${
                    metrics.active_jobs > 0 ? 'text-amber-800 dark:text-amber-300' : 'text-[#0f172a] dark:text-slate-100'
                  }`}
                >
                  {metrics.active_jobs}
                </p>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1">Pekerjaan aktif</p>
              </div>

              <div className="bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/70 rounded-xl p-3 sm:p-3.5">
                <p
                  className={`text-lg sm:text-xl font-bold tabular-nums leading-tight ${
                    metrics.issues_30d > 0 ? 'text-rose-700 dark:text-rose-300' : 'text-[#0f172a] dark:text-slate-100'
                  }`}
                >
                  {metrics.issues_30d}
                </p>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1">Masalah 30 hari</p>
              </div>

              <div className="bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/70 rounded-xl p-3 sm:p-3.5">
                <p className="text-lg sm:text-xl font-bold tabular-nums leading-tight text-[#0f172a] dark:text-slate-100">
                  {formatDurationMinutes(metrics.avg_repair_minutes, true)}
                </p>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1">Rata-rata perbaikan</p>
              </div>

              <div className="bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/70 rounded-xl p-3 sm:p-3.5">
                <p className="text-lg sm:text-xl font-bold tabular-nums leading-tight text-[#0f172a] dark:text-slate-100">
                  {formatDurationMinutes(metrics.downtime_month_minutes, false)}
                </p>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1">Downtime bulan ini</p>
              </div>
            </div>
          </section>

          {/* 2. Navigasi 4 Tab Utama (Grid 2x2) */}
          <nav aria-label="Navigasi Kartu Mesin" className="grid grid-cols-2 gap-2.5">
            {tabItems.map((tab) => {
              const isActive = activeTab === tab.key;
              const isLapor = tab.key === 'lapor';

              let tabStyleClass =
                'bg-slate-50 dark:bg-[#0f172a] border-slate-200 dark:border-slate-700/70 text-[#0f172a] dark:text-slate-100 hover:border-slate-300 dark:hover:border-slate-700 hover:bg-slate-100 dark:hover:bg-[#1e293b]';
              let subStyleClass = 'text-slate-600 dark:text-slate-400';

              if (isActive && isLapor) {
                tabStyleClass =
                  'bg-[#F2746B] border-[#FCA5A5]/80 text-[#1F0C0C] shadow-lg shadow-rose-500/20';
                subStyleClass = 'text-[#3D1515] font-medium';
              } else if (isActive) {
                tabStyleClass =
                  'bg-amber-400/15 border-amber-400/70 text-amber-800 dark:text-amber-300 shadow-md shadow-amber-500/10';
                subStyleClass = 'text-amber-700 dark:text-amber-300/80';
              }

              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActiveTab(tab.key)}
                  className={`luxury-tactile rounded-xl border px-3 py-3 text-center cursor-pointer transition-colors duration-150 ${tabStyleClass}`}
                >
                  <p className="text-sm font-bold leading-tight">{tab.title}</p>
                  <p className={`text-[11px] mt-0.5 leading-tight ${subStyleClass}`}>
                    {tab.subtitle}
                  </p>
                </button>
              );
            })}
          </nav>

          {/* 3. Konten Tab Aktif */}
          <section className="bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/70 rounded-2xl p-4 sm:p-5 shadow-lg shadow-black/25">
            {/* TAB 1: SPEK (DATA MESIN) */}
            {activeTab === 'spek' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-700/70">
                  <div>
                    <h3 className="text-sm sm:text-base font-bold text-[#0f172a] dark:text-slate-100">
                      Spesifikasi &amp; Data Teknis Mesin
                    </h3>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                      Informasi identitas aset dan spesifikasi teknis terverifikasi di Master Mesin
                    </p>
                  </div>
                  {spec.kritikalitas && (
                    <span
                      className={`px-2.5 py-1 rounded-full border text-[11px] font-semibold shrink-0 ${
                        spec.kritikalitas === 'Critical' || spec.kritikalitas === 'High'
                          ? 'bg-rose-50 dark:bg-rose-500/15 border-rose-500/35 text-rose-700 dark:text-rose-300'
                          : spec.kritikalitas === 'Medium'
                            ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-500/35 text-amber-800 dark:text-amber-300'
                            : 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/35 text-emerald-700 dark:text-emerald-300'
                      }`}
                    >
                      {spec.kritikalitas}
                    </span>
                  )}
                </div>

                {spec.foto_url && (
                  <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700/70 bg-slate-50 dark:bg-[#0f172a]">
                    <img
                      src={spec.foto_url}
                      alt={`Foto ${asset.asset_name}`}
                      className="w-full max-h-56 object-cover"
                      loading="lazy"
                    />
                  </div>
                )}

                {/* Identitas & Lokasi */}
                <div className="space-y-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-800 dark:text-amber-300/90">
                    Identitas &amp; Lokasi
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {[
                      { label: 'Kode Mesin', value: asset.asset_code, mono: true },
                      { label: 'ID Sistem', value: asset.system_code || '—', mono: true },
                      { label: 'Divisi', value: asset.divisi || '—' },
                      { label: 'Gedung / Area', value: asset.gedung_area || asset.facility || '—' },
                      { label: 'Lokasi', value: asset.lokasi || '—' },
                      {
                        label: 'Ruangan / Area Proses',
                        value:
                          asset.room_code && asset.room_code !== 'RM00'
                            ? `${asset.room_code}${asset.room_name ? ` — ${asset.room_name}` : ''}`
                            : asset.room_name || asset.area_proses || '—',
                      },
                      { label: 'Posisi Fisik', value: asset.physical_position || '—' },
                      {
                        label: 'Program PM',
                        value: asset.ikut_pm ? 'Aktif (Terjadwal PM)' : 'Nonaktif PM',
                      },
                    ].map((row) => (
                      <div
                        key={row.label}
                        className="bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800/80 rounded-xl px-3 py-2.5"
                      >
                        <p className="text-[10px] text-slate-600 dark:text-slate-400">{row.label}</p>
                        <p
                          className={`text-xs font-semibold text-[#0f172a] dark:text-slate-100 mt-0.5 break-words ${
                            row.mono ? 'font-mono text-amber-800 dark:text-amber-300' : ''
                          }`}
                        >
                          {row.value}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Spesifikasi Teknis */}
                <div className="space-y-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-800 dark:text-amber-300/90">
                    Spesifikasi Teknis
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {[
                      { label: 'Merk', value: spec.merk || '—' },
                      { label: 'Model / Tipe', value: spec.model || '—' },
                      { label: 'No. Seri', value: spec.no_seri || '—', mono: true },
                      { label: 'Tahun', value: spec.tahun || '—' },
                      { label: 'Kapasitas', value: spec.kapasitas || '—' },
                      { label: 'Daya', value: spec.daya || '—' },
                      { label: 'Tegangan', value: spec.tegangan || '—' },
                      { label: 'Vendor / Supplier', value: spec.vendor || '—' },
                      { label: 'Tgl Instalasi', value: formatDateId(spec.tgl_instalasi) },
                    ].map((row) => (
                      <div
                        key={row.label}
                        className="bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800/80 rounded-xl px-3 py-2.5"
                      >
                        <p className="text-[10px] text-slate-600 dark:text-slate-400">{row.label}</p>
                        <p
                          className={`text-xs font-semibold text-[#0f172a] dark:text-slate-100 mt-0.5 break-words ${
                            row.mono ? 'font-mono' : ''
                          }`}
                        >
                          {row.value}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Komponen Utama / Spek Lain / Catatan */}
                {(spec.komponen_utama || spec.spek_lain || spec.catatan || asset.catatan_pm) && (
                  <div className="space-y-2">
                    {spec.komponen_utama && (
                      <div className="bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800/80 rounded-xl p-3">
                        <p className="text-[10px] font-semibold text-slate-600 dark:text-slate-400">Komponen Utama</p>
                        <p className="text-xs text-slate-700 dark:text-slate-200 mt-1 whitespace-pre-line leading-relaxed">
                          {spec.komponen_utama}
                        </p>
                      </div>
                    )}
                    {spec.spek_lain && (
                      <div className="bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800/80 rounded-xl p-3">
                        <p className="text-[10px] font-semibold text-slate-600 dark:text-slate-400">
                          Spesifikasi Tambahan
                        </p>
                        <p className="text-xs text-slate-700 dark:text-slate-200 mt-1 whitespace-pre-line leading-relaxed">
                          {spec.spek_lain}
                        </p>
                      </div>
                    )}
                    {(spec.catatan || asset.catatan_pm) && (
                      <div className="bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800/80 rounded-xl p-3">
                        <p className="text-[10px] font-semibold text-slate-600 dark:text-slate-400">Catatan Teknis</p>
                        <p className="text-xs text-slate-700 dark:text-slate-200 mt-1 whitespace-pre-line leading-relaxed">
                          {[spec.catatan, asset.catatan_pm].filter(Boolean).join('\n')}
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {safeManualUrl && (
                  <a
                    href={safeManualUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-amber-400/15 border border-amber-400/40 text-amber-800 dark:text-amber-300 hover:bg-amber-400/20 text-xs font-semibold transition-colors"
                  >
                    <FlaticonIcon name="document" size="sm" />
                    Buka Dokumen / Manual Mesin
                  </a>
                )}
              </div>
            )}

            {/* TAB 2: AKTIFITAS (SEMUA RIWAYAT) */}
            {activeTab === 'aktifitas' && (
              <div className="space-y-4">
                <div className="pb-2 border-b border-slate-200 dark:border-slate-700/70">
                  <h3 className="text-sm sm:text-base font-bold text-[#0f172a] dark:text-slate-100">
                    Riwayat Aktivitas Mesin
                  </h3>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                    Rekam jejak kerusakan, Work Order, Preventive Maintenance, dan Logbook shift
                  </p>
                </div>

                {/* Filter Pill Horizontal */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 -mx-1 px-1">
                  {ACTIVITY_FILTERS.map((f) => {
                    const active = activityFilter === f.key;
                    return (
                      <button
                        key={f.key}
                        type="button"
                        onClick={() => setActivityFilter(f.key)}
                        className={`px-3 py-1.5 rounded-full border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                          active
                            ? 'bg-amber-400 text-[#0B1120] border-amber-300'
                            : 'bg-slate-50 dark:bg-[#0f172a] border-slate-200 dark:border-slate-700/70 text-[#475569] dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        {f.label}{' '}
                        <span
                          className={`ml-0.5 text-[10px] font-mono ${
                            active ? 'text-[#0B1120]/80' : 'text-slate-500'
                          }`}
                        >
                          ({activityCounts[f.key]})
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Daftar Aktivitas */}
                {filteredActivities.length === 0 ? (
                  <div className="bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800/80 rounded-xl p-6 text-center space-y-1.5">
                    <FlaticonIcon
                      name="time-past"
                      size="lg"
                      className="text-slate-500 mx-auto"
                    />
                    <p className="text-xs font-semibold text-[#475569] dark:text-slate-300">
                      Belum ada riwayat aktivitas
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Data aktivitas mesin untuk kategori ini belum tercatat.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {filteredActivities.map((item) => (
                      <article
                        key={item.id}
                        className="bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/70 rounded-xl p-3.5 space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${getCategoryBadgeClass(
                                item.category
                              )}`}
                            >
                              {item.category_label}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${getStatusPillClass(
                                item.status
                              )}`}
                            >
                              {item.status}
                            </span>
                            {item.code && (
                              <span className="text-[10px] font-mono text-slate-500">
                                {item.code}
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                            {formatDateId(item.date)}
                            {item.time ? ` · ${item.time}` : ''}
                          </span>
                        </div>

                        <h4 className="text-xs sm:text-sm font-semibold text-[#0f172a] dark:text-slate-100 leading-snug">
                          {item.title}
                        </h4>

                        {item.notes && (
                          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-3">
                            {item.notes}
                          </p>
                        )}

                        {(item.actor || item.duration_minutes) && (
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 border-t border-slate-200 dark:border-slate-800/70 text-[11px] text-slate-600 dark:text-slate-400">
                            {item.actor && (
                              <span className="inline-flex items-center gap-1">
                                <FlaticonIcon name="user" size="xs" className="text-slate-500" />
                                {item.actor}
                              </span>
                            )}
                            {item.duration_minutes !== null && item.duration_minutes > 0 && (
                              <span className="inline-flex items-center gap-1 tabular-nums">
                                <FlaticonIcon name="clock" size="xs" className="text-slate-500" />
                                {formatDurationMinutes(item.duration_minutes)}
                              </span>
                            )}
                          </div>
                        )}
                      </article>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* TAB 3: RIWAYAT PM (KHUSUS PM) */}
            {activeTab === 'riwayat_pm' && (
              <div className="space-y-4">
                <div className="pb-2 border-b border-slate-200 dark:border-slate-700/70">
                  <h3 className="text-sm sm:text-base font-bold text-[#0f172a] dark:text-slate-100">
                    Riwayat Preventive Maintenance (PM)
                  </h3>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                    Rekam jejak pelaksanaan PM khusus untuk mesin {asset.asset_name}
                  </p>
                </div>

                {/* Ringkasan Total PM */}
                <div className="grid grid-cols-3 gap-2">
                  <div className="bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/70 rounded-xl p-3">
                    <p className="text-lg font-bold text-amber-800 dark:text-amber-300 tabular-nums">
                      {pmSummary.total_count}×
                    </p>
                    <p className="text-[10px] text-slate-600 dark:text-slate-400 mt-0.5">Total PM Selesai</p>
                  </div>
                  <div className="bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/70 rounded-xl p-3">
                    <p className="text-lg font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
                      {pmSummary.normal_count}
                    </p>
                    <p className="text-[10px] text-slate-600 dark:text-slate-400 mt-0.5">Hasil Normal</p>
                  </div>
                  <div className="bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/70 rounded-xl p-3">
                    <p
                      className={`text-lg font-bold tabular-nums ${
                        pmSummary.ng_count > 0 ? 'text-rose-700 dark:text-rose-300' : 'text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {pmSummary.ng_count}
                    </p>
                    <p className="text-[10px] text-slate-600 dark:text-slate-400 mt-0.5">Temuan NG</p>
                  </div>
                </div>

                {/* Jadwal PM Aktif & PM Terakhir */}
                <div className="bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/70 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="text-slate-600 dark:text-slate-400">PM Terakhir: </span>
                    <span className="font-semibold text-[#0f172a] dark:text-slate-100">
                      {pmSummary.last_pm_date ? formatDateId(pmSummary.last_pm_date) : 'Belum pernah'}
                    </span>
                  </div>
                  {pmSummary.active_plans.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {pmSummary.active_plans.map((p) => (
                        <span
                          key={p.id}
                          className="px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-500/15 border border-amber-500/35 text-amber-800 dark:text-amber-300 text-[10px] font-semibold"
                        >
                          Plan {p.frekuensi}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Daftar Track Record PM */}
                {pmHistories.length === 0 ? (
                  <div className="bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800/80 rounded-xl p-6 text-center space-y-1.5">
                    <FlaticonIcon
                      name="calendar-check"
                      size="lg"
                      className="text-slate-500 mx-auto"
                    />
                    <p className="text-xs font-semibold text-[#475569] dark:text-slate-300">
                      Belum ada riwayat pelaksanaan PM
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Track record Preventive Maintenance untuk mesin ini akan muncul di sini setelah
                      PM dilakukan.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {pmHistories.map((pm) => (
                      <article
                        key={pm.id}
                        className="bg-slate-50 dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/70 rounded-xl p-3.5 space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-500/15 border border-amber-500/35 text-amber-800 dark:text-amber-300 text-[10px] font-semibold">
                              PM {pm.frekuensi}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${getStatusPillClass(
                                pm.hasil
                              )}`}
                            >
                              {pm.hasil}
                            </span>
                            <span className="text-[10px] font-mono text-slate-500">
                              {pm.history_code}
                            </span>
                          </div>
                          <span className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                            {formatDateId(pm.tanggal)} · Shift {pm.shift}
                          </span>
                        </div>

                        <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                          {pm.catatan || `Pelaksanaan PM ${pm.frekuensi} — hasil ${pm.hasil}.`}
                        </p>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200 dark:border-slate-800/70 text-[11px] text-slate-600 dark:text-slate-400">
                          <span className="inline-flex items-center gap-1">
                            <FlaticonIcon name="user" size="xs" className="text-slate-500" />
                            {pm.teknisi || 'Tim Maintenance'}
                          </span>
                          {pm.no_wo && (
                            <span className="font-mono text-[10px] text-amber-800 dark:text-amber-300">
                              Ref WO: {pm.no_wo}
                            </span>
                          )}
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* TAB 4: LAPOR (ADA MASALAH) */}
            {activeTab === 'lapor' && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-[#0f172a] dark:text-slate-100">
                    Lapor Kendala Lapangan (Form Pelaporan)
                  </h3>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                    Laporan langsung memancarkan notifikasi real-time ke seluruh tim Maintenance
                  </p>
                </div>

                {submittedReceipt ? (
                  <div className="bg-slate-50 dark:bg-[#0f172a] rounded-2xl border border-emerald-500/35 p-5 sm:p-6 text-center space-y-3">
                    <div className="w-12 h-12 rounded-2xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-500/35 text-emerald-700 dark:text-emerald-300 mx-auto flex items-center justify-center">
                      <FlaticonIcon name="check-circle" variant="sr" size="xl" />
                    </div>
                    <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300">
                      Laporan terkirim ke tim maintenance
                    </p>
                    <h4 className="text-2xl font-semibold font-mono text-amber-800 dark:text-amber-300">
                      {submittedReceipt.report_code}
                    </h4>
                    <p className="text-xs text-[#475569] dark:text-slate-300">
                      Mesin <strong>{submittedReceipt.asset_code}</strong> —{' '}
                      {submittedReceipt.asset_name} (
                      <span className="text-amber-800 dark:text-amber-300 font-semibold">
                        {submittedReceipt.status_mesin}
                      </span>
                      )
                    </p>
                    <div className="pt-2 flex flex-wrap justify-center gap-2">
                      <TactileButton
                        variant="gold"
                        onClick={resetFormForAnother}
                        icon="plus"
                        className="px-4 py-2 text-xs"
                      >
                        Buat Laporan Lain
                      </TactileButton>
                      <TactileButton
                        variant="secondary"
                        onClick={() => {
                          resetFormForAnother();
                          setActivityFilter('kerusakan');
                          setActiveTab('aktifitas');
                        }}
                        className="px-4 py-2 text-xs"
                      >
                        Lihat di Aktifitas
                      </TactileButton>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleSubmit} className="space-y-4">
                    <LocalDraftBadge
                      hasDraft={qrDraft.hasDraft}
                      lastSavedAt={qrDraft.lastSavedAt}
                      onResetDraft={() => {
                        qrDraft.clearDraft();
                        setNamaPelaporInput(null);
                        setDepartemen('Produksi');
                        setStatusMesin('Beroperasi dengan Kendala');
                        setDeskripsi('');
                        setSignatureResult(null);
                      }}
                      compact
                    />
                    {/* Anti-spam Honeypot */}
                    <input
                      type="text"
                      tabIndex={-1}
                      autoComplete="off"
                      aria-hidden="true"
                      value={honeypot}
                      onChange={(e) => setHoneypot(e.target.value)}
                      className="hidden"
                    />

                    {/* Pelapor & Departemen */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="text-xs font-semibold text-[#475569] dark:text-slate-300 block mb-1.5">
                          Nama Pelapor <span className="text-rose-600 dark:text-rose-400">*</span>
                        </label>
                        <div className="relative">
                          <FlaticonIcon
                            name="user"
                            size="sm"
                            className="text-slate-500 absolute left-3 top-2.5"
                          />
                          <input
                            required
                            type="text"
                            value={namaPelapor}
                            onChange={(e) => setNamaPelaporInput(e.target.value)}
                            placeholder="Nama operator / pelapor"
                            className="luxury-input w-full pl-9 pr-3 py-2 rounded-xl text-xs font-semibold"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="text-xs font-semibold text-[#475569] dark:text-slate-300 block mb-1.5">
                          Departemen <span className="text-rose-600 dark:text-rose-400">*</span>
                        </label>
                        <SearchableSelect
                          value={departemen}
                          onChange={(val) =>
                            setDepartemen(val as (typeof DEPARTEMEN_OPTIONS)[number])
                          }
                          className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
                        >
                          {DEPARTEMEN_OPTIONS.map((d) => (
                            <option key={d} value={d}>
                              {d}
                            </option>
                          ))}
                        </SearchableSelect>
                      </div>
                    </div>

                    {/* Status Kondisi Mesin Saat Ini */}
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-[#475569] dark:text-slate-300 block">
                        Status Kondisi Mesin Saat Ini <span className="text-rose-600 dark:text-rose-400">*</span>
                      </label>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        {STATUS_MESIN_OPTIONS.map((opt) => {
                          const active = statusMesin === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => setStatusMesin(opt.value)}
                              className={`luxury-tactile p-3 rounded-xl border text-left cursor-pointer transition-[transform,background-color,border-color,color] duration-[180ms] ${
                                active
                                  ? opt.tone === 'kritis'
                                    ? 'bg-rose-50 dark:bg-rose-500/15 border-rose-500/60 text-rose-700 dark:text-rose-300'
                                    : 'bg-amber-50 dark:bg-amber-500/15 border-amber-500/60 text-amber-800 dark:text-amber-300'
                                  : 'bg-slate-50 dark:bg-[#0f172a] border-slate-200 dark:border-slate-700/70 text-[#475569] dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                              }`}
                            >
                              <p className="text-xs font-bold">{opt.label}</p>
                              <p className="text-[10px] opacity-80 mt-0.5 leading-snug">
                                {opt.desc}
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Deskripsi Kendala / Kerusakan */}
                    <div>
                      <label className="text-xs font-semibold text-[#475569] dark:text-slate-300 block mb-1.5">
                        Deskripsi Kendala / Kerusakan <span className="text-rose-600 dark:text-rose-400">*</span>
                      </label>
                      <textarea
                        required
                        rows={3}
                        value={deskripsi}
                        onChange={(e) => setDeskripsi(e.target.value)}
                        placeholder="Jelaskan gejala, bunyi tidak normal, kode error panel, atau bagian yang bermasalah..."
                        className="luxury-input w-full px-3.5 py-2.5 rounded-xl text-xs leading-relaxed"
                      />
                    </div>

                    {/* Tanda Tangan Digital Pelapor */}
                    <SignatureCanvas
                      label="Tanda Tangan Digital Pelapor *"
                      signerName={namaPelapor || 'Pelapor Lapangan'}
                      filePrefix={`pelapor_${asset.asset_code}`}
                      uploadToStorage={isAuthenticated}
                      onSave={(res) => setSignatureResult(res)}
                      onClear={() => setSignatureResult(null)}
                      height={130}
                    />

                    {submitError && (
                      <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-500/15 border border-rose-500/40 text-rose-700 dark:text-rose-300 text-xs font-medium flex items-start gap-2">
                        <FlaticonIcon
                          name="shield-exclamation"
                          variant="sr"
                          size="md"
                          className="mt-0.5 shrink-0"
                        />
                        <span>{submitError}</span>
                      </div>
                    )}

                    <TactileButton
                      type="submit"
                      variant="gold"
                      disabled={submitting}
                      icon="check-circle"
                      iconVariant="sr"
                      className="w-full py-3 text-xs font-bold"
                    >
                      {submitting
                        ? 'Mengirim Laporan...'
                        : 'Kirim Laporan Masalah & Notifikasi MTC'}
                    </TactileButton>
                  </form>
                )}
              </div>
            )}
          </section>
        </>
      )}

      <QrScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={(parsed) => {
          if (parsed.kind === 'machine') {
            setScannedMachineCode(parsed.code);
            setSubmittedReceipt(null);
            setSubmitError(null);
            setDeskripsi('');
            setSignatureResult(null);
          } else {
            setLookupError('QR yang dipindai bukan QR Mesin.');
          }
        }}
      />
    </div>
  );

  if (embedded) {
    return (
      <div className="bg-[#f8fafc] dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/70 rounded-2xl p-4 sm:p-5 shadow-2xl">
        {mainContent}
      </div>
    );
  }

  return (
    <div className="min-h-screen w-full bg-[#f8fafc] dark:bg-[#0f172a] text-[#0f172a] dark:text-slate-100 overflow-y-auto py-4 sm:py-6 px-3.5 sm:px-4 lenis-scroller">
      <div className="max-w-xl mx-auto pb-8">{mainContent}</div>
    </div>
  );
};
