import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { isOperationalRole } from '../../lib/rbac';
import { useTabStore } from '../../stores/useTabStore';
import {
  shiftCodeToNumber,
  shiftNumberToCode,
  useShiftSessionStore,
  type ShiftDraftItem,
} from '../../store/useShiftSessionStore';
import { useRealtimeSync } from '../../hooks/useRealtimeSync';
import { useServerShiftClock } from '../../hooks/useServerShiftClock';
import { useServerTime } from '../../hooks/useServerTime';
import { verifyTechnicianSecurityBeforeSave } from '../../hooks/useSecurityGuard';
import { useMasterAssetsWithSpecs } from '../../hooks/useMasterDatabaseQueries';
import {
  usePmChecklistTemplates,
  usePmPlans,
  useSubmitPmExecution,
  type PmChecklistAnswer,
  type PmFrequency,
} from '../../hooks/useMaintenanceQueries';
import {
  formatShortDateId,
  resolveEffectiveFrequency,
} from '../../utils/pmScheduleEngine';
import type { ParsedPmChecklistRoute } from '../../utils/pmChecklistLauncher';
import { ShiftGateModal } from '../../components/shift/ShiftGateModal';
import { ShiftTechnicianSelector } from '../../components/shift/ShiftTechnicianSelector';
import { ImageFileUploader } from '../../components/ui/ImageFileUploader';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { SkeletonCard } from '../../components/ui/SkeletonShimmer';

interface PmStandaloneChecklistPageProps {
  route: ParsedPmChecklistRoute;
}

const FULL_FREQUENCIES: PmFrequency[] = [
  'Harian',
  'Mingguan',
  '2 Mingguan',
  'Bulanan',
  '2 Bulanan',
  '3 Bulanan',
  '6 Bulanan',
  'Tahunan',
];

const DEFAULT_STANDARD_CHECKLIST: PmChecklistAnswer[] = [
  {
    kode: 'STD-01',
    pertanyaan: 'Kondisi kebersihan & pelumasan mesin',
    tipe: 'ok_ng',
    satuan: '',
    status: 'OK',
    nilai: '',
    catatan: '',
  },
  {
    kode: 'STD-02',
    pertanyaan: 'Getaran, suara abnormal & suhu motor/bearing',
    tipe: 'ok_ng',
    satuan: '',
    status: 'OK',
    nilai: '',
    catatan: '',
  },
  {
    kode: 'STD-03',
    pertanyaan: 'Kekencangan baut, belt, rantai & safety guard',
    tipe: 'ok_ng',
    satuan: '',
    status: 'OK',
    nilai: '',
    catatan: '',
  },
];

export const PmStandaloneChecklistPage: React.FC<PmStandaloneChecklistPageProps> = ({ route }) => {
  // Aktifkan Realtime Sync + Server Shift Clock + Single-Account Shift Protection di Tab Baru
  useRealtimeSync();
  useServerShiftClock();

  const qc = useQueryClient();
  const currentUser = useTabStore((s) => s.currentUser);
  const canOperate = isOperationalRole(currentUser?.role);

  const activeShiftCode = useShiftSessionStore((s) => s.activeShiftCode);
  const operationalDate = useShiftSessionStore((s) => s.operationalDate);
  const serverWibTimeFull = useShiftSessionStore((s) => s.serverWibTimeFull);
  const isInOverlapWindow = useShiftSessionStore((s) => s.isInOverlapWindow);
  const activeTechnicians = useShiftSessionStore((s) => s.activeTechnicians);
  const allMasterTechnicians = useShiftSessionStore((s) => s.allMasterTechnicians);
  const openTeamModal = useShiftSessionStore((s) => s.openTeamModal);
  const openShiftSwitchModal = useShiftSessionStore((s) => s.openShiftSwitchModal);
  const registerDraftSaver = useShiftSessionStore((s) => s.registerDraftSaver);
  const unregisterDraftSaver = useShiftSessionStore((s) => s.unregisterDraftSaver);

  const { wibDate } = useServerTime(60_000);
  const { data: assets = [], isLoading: loadingAssets } = useMasterAssetsWithSpecs();
  const { data: plans = [], isLoading: loadingPlans } = usePmPlans();
  const { data: templates = [], isLoading: loadingTemplates } = usePmChecklistTemplates();
  const submitPm = useSubmitPmExecution();

  // Resolve target machine & plan from URL params
  const resolvedAsset = useMemo(() => {
    const key = route.machineId.trim().toLowerCase();
    if (!key || key === 'manual') return null;
    return (
      assets.find((a) => a.id.toLowerCase() === key) ||
      assets.find((a) => a.asset_code.toLowerCase() === key) ||
      assets.find((a) => a.asset_name.toLowerCase() === key) ||
      null
    );
  }, [assets, route.machineId]);

  const resolvedPlan = useMemo(() => {
    if (route.planId) {
      const exact = plans.find((p) => p.id === route.planId);
      if (exact) return exact;
    }
    if (!resolvedAsset) return null;
    return (
      plans.find(
        (p) =>
          p.is_active &&
          (p.asset_id === resolvedAsset.id ||
            (p.lokasi.toLowerCase() === resolvedAsset.lokasi.toLowerCase() &&
              p.mesin.toLowerCase() === resolvedAsset.asset_name.toLowerCase()))
      ) || null
    );
  }, [plans, route.planId, resolvedAsset]);

  // Dynamic browser tab title per machine so multiple parallel checklist tabs are clearly distinguishable
  useEffect(() => {
    const prevTitle = document.title;
    const machineLabel =
      resolvedAsset?.asset_name ||
      resolvedPlan?.mesin ||
      (route.machineId && route.machineId !== 'manual' ? route.machineId : 'Input Baru');
    document.title = `Checklist PM - ${machineLabel} | MTC Core`;
    return () => {
      document.title = prevTitle;
    };
  }, [resolvedAsset, resolvedPlan, route.machineId]);

  // Default values derived cleanly from loaded asset/plan/templates (tanpa cascading setState di useEffect)
  const defaultMesin = useMemo(
    () =>
      resolvedAsset?.asset_name ||
      resolvedPlan?.mesin ||
      (route.machineId !== 'manual' ? route.machineId : ''),
    [resolvedAsset, resolvedPlan, route.machineId]
  );

  const defaultLokasi = useMemo(
    () => resolvedAsset?.lokasi || resolvedPlan?.lokasi || 'Mesin LBI 1',
    [resolvedAsset, resolvedPlan]
  );

  const defaultFreq = useMemo<PmFrequency>(() => {
    const raw = (
      route.frekuensi ||
      (resolvedPlan
        ? resolveEffectiveFrequency(resolvedPlan.frekuensi, resolvedPlan.catatan)
        : 'Bulanan')
    ) as PmFrequency;
    return FULL_FREQUENCIES.includes(raw) ? raw : 'Bulanan';
  }, [route.frekuensi, resolvedPlan]);

  const defaultDate = route.targetDate || operationalDate || wibDate;

  const defaultAnswers = useMemo<PmChecklistAnswer[]>(() => {
    const keys = [resolvedAsset?.asset_code, resolvedAsset?.asset_name, resolvedPlan?.mesin]
      .filter(Boolean)
      .map((s) => String(s).trim().toLowerCase());

    const matching = templates.filter(
      (t) => t.is_active && keys.includes(t.mesin_kunci.trim().toLowerCase())
    );

    if (matching.length > 0) {
      return matching.map((t) => ({
        kode: t.kode,
        pertanyaan: t.pertanyaan,
        tipe: t.tipe,
        satuan: t.satuan,
        status: 'OK',
        nilai: '',
        catatan: '',
      }));
    }
    return DEFAULT_STANDARD_CHECKLIST.map((item) => ({ ...item }));
  }, [resolvedAsset, resolvedPlan, templates]);

  // Local isolated override state for this browser tab (mencegah race condition draft vs initial hydration)
  const [mesinOverride, setMesinOverride] = useState<string | null>(null);
  const [lokasiOverride, setLokasiOverride] = useState<string | null>(null);
  const [freqOverride, setFreqOverride] = useState<PmFrequency | null>(null);
  const [dateOverride, setDateOverride] = useState<string | null>(null);
  const [answersOverride, setAnswersOverride] = useState<PmChecklistAnswer[] | null>(null);

  const execMesin = mesinOverride ?? defaultMesin;
  const execLokasi = lokasiOverride ?? defaultLokasi;
  const execFreq = freqOverride ?? defaultFreq;
  const execDate = dateOverride ?? defaultDate;
  const answers = answersOverride ?? defaultAnswers;

  const setExecMesin = setMesinOverride;
  const setExecFreq = setFreqOverride;
  const setExecDate = setDateOverride;
  const updateAnswers = useCallback(
    (updater: (prev: PmChecklistAnswer[]) => PmChecklistAnswer[]) => {
      setAnswersOverride((prev) => updater(prev ?? defaultAnswers));
    },
    [defaultAnswers]
  );

  const [execShift, setExecShift] = useState<number>(1);
  const [execPicTechIds, setExecPicTechIds] = useState<string[]>([]);
  const [execTek1, setExecTek1] = useState('');
  const [execTek2, setExecTek2] = useState('');
  const [execTek3, setExecTek3] = useState('');
  const [execCatatan, setExecCatatan] = useState('');
  const [execFotoPath, setExecFotoPath] = useState('');
  const [execFotoUrl, setExecFotoUrl] = useState('');
  const [autoWoOnNg, setAutoWoOnNg] = useState(true);
  const [formDirty, setFormDirty] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [draftNotice, setDraftNotice] = useState<string | null>(null);
  const [submitResult, setSubmitResult] = useState<{
    history_code: string;
    hasil: string;
    no_wo: string;
  } | null>(null);

  const draftHydratedRef = useRef(false);

  // Hydrate shift draft if ?draftId=... is present (tidak akan pernah ditimpa default hydration!)
  useEffect(() => {
    if (!route.draftId || !activeShiftCode || draftHydratedRef.current) return;
    draftHydratedRef.current = true;

    void supabase
      .rpc('rpc_get_shift_drafts', { p_shift_code: activeShiftCode })
      .then(({ data }) => {
        if (!Array.isArray(data)) return;
        const found = (data as ShiftDraftItem[]).find(
          (d) => d.module === 'pm' && d.id === route.draftId
        );
        if (!found) return;
        const dp = (found.draft_payload || {}) as Record<string, unknown>;
        if (typeof dp.execMesin === 'string' && dp.execMesin) setMesinOverride(dp.execMesin);
        if (typeof dp.execLokasi === 'string' && dp.execLokasi) setLokasiOverride(dp.execLokasi);
        if (typeof dp.execFreq === 'string' && dp.execFreq) {
          setFreqOverride(dp.execFreq as PmFrequency);
        }
        if (typeof dp.execDate === 'string' && dp.execDate) setDateOverride(dp.execDate);
        if (typeof dp.execCatatan === 'string') setExecCatatan(dp.execCatatan);
        if (Array.isArray(dp.answers) && dp.answers.length > 0) {
          setAnswersOverride(dp.answers as PmChecklistAnswer[]);
        }
        if (Array.isArray(dp.execPicTechIds)) {
          const ids = dp.execPicTechIds as string[];
          setExecPicTechIds(ids);
          const names = ids
            .map((id) => allMasterTechnicians.find((t) => t.id === id)?.nama || '')
            .filter(Boolean);
          setExecTek1(names[0] || '');
          setExecTek2(names[1] || '');
          setExecTek3(names[2] || '');
        }
        setDraftNotice(`Draft shift "${found.title}" berhasil dimuat ulang.`);
        setFormDirty(true);
      });
  }, [route.draftId, activeShiftCode, allMasterTechnicians]);

  // Warn before closing tab if form has unsaved edits
  useEffect(() => {
    if (!formDirty || submitResult) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [formDirty, submitResult]);

  // Independent draft saver per browser tab (Hard Cutoff + manual Save Draft)
  const tabDraftKey = useMemo(
    () => `pm-standalone-${route.machineId}-${route.planId || 'adhoc'}-${route.targetDate || 'today'}`,
    [route.machineId, route.planId, route.targetDate]
  );

  const saveDraftInternal = useCallback(
    async (isAutoCutoff: boolean) => {
      if (!canOperate || submitResult) return;
      if (isAutoCutoff && !formDirty) return;
      if (!execMesin.trim() && answers.length === 0) return;

      const effOpDate = operationalDate || wibDate;
      const effShiftCode = activeShiftCode || shiftNumberToCode(execShift);

      await supabase.rpc('rpc_save_operational_draft', {
        p_modul: 'pm_histories',
        p_operational_date: effOpDate,
        p_shift_code: effShiftCode,
        p_title: execMesin.trim() || 'Draft Checklist PM',
        p_pic_technician_ids: execPicTechIds,
        p_draft_payload: {
          selectedPlanId: resolvedPlan?.id || route.planId || '',
          execAssetId: resolvedAsset?.id || '',
          execMesin: execMesin.trim(),
          execLokasi,
          execFreq,
          execDate: execDate || effOpDate,
          execPicTechIds,
          execCatatan,
          answers,
        },
      });
      qc.invalidateQueries({ queryKey: ['pm_histories'] });
      qc.invalidateQueries({ queryKey: ['shift_drafts_banner'] });
    },
    [
      activeShiftCode,
      answers,
      canOperate,
      execCatatan,
      execDate,
      execFreq,
      execLokasi,
      execMesin,
      execPicTechIds,
      execShift,
      formDirty,
      operationalDate,
      qc,
      resolvedAsset?.id,
      resolvedPlan?.id,
      route.planId,
      submitResult,
      wibDate,
    ]
  );

  useEffect(() => {
    registerDraftSaver(tabDraftKey, () => saveDraftInternal(true));
    return () => unregisterDraftSaver(tabDraftKey);
  }, [registerDraftSaver, unregisterDraftSaver, tabDraftKey, saveDraftInternal]);

  const handleManualSaveDraft = async () => {
    if (savingDraft) return;
    setSavingDraft(true);
    setDraftNotice(null);
    try {
      await saveDraftInternal(false);
      setFormDirty(false);
      setDraftNotice('Draft checklist berhasil disimpan untuk shift aktif Anda.');
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Gagal menyimpan draft shift.');
    } finally {
      setSavingDraft(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canOperate || !execMesin.trim()) return;
    if (execPicTechIds.length === 0) {
      alert('Pilih minimal 1 teknisi pelaksana PM pada daftar Tim Shift Aktif.');
      return;
    }
    if (!(await verifyTechnicianSecurityBeforeSave())) {
      return;
    }

    const effShift = activeShiftCode ? shiftCodeToNumber(activeShiftCode) : execShift;
    const effOpDate = operationalDate || wibDate;
    const effShiftCode = activeShiftCode || shiftNumberToCode(effShift);
    const submitDate = execDate || effOpDate;
    const masukPeriode = route.targetDate || submitDate;

    try {
      const res = await submitPm.mutateAsync({
        plan_id: resolvedPlan?.id || route.planId || null,
        asset_id: resolvedAsset?.id || null,
        lokasi: execLokasi,
        mesin: execMesin.trim(),
        tanggal: submitDate,
        shift: effShift,
        teknisi_1: execTek1 || currentUser?.full_name || 'Teknisi',
        teknisi_2: execTek2,
        teknisi_3: execTek3,
        frekuensi: execFreq,
        masuk_periode: masukPeriode,
        catatan: execCatatan.trim(),
        detail_cek: answers,
        foto_path: execFotoPath,
        foto_url: execFotoUrl,
        auto_create_wo_on_ng: autoWoOnNg,
      });

      if (res?.id) {
        await supabase.rpc('rpc_attach_shift_pic_metadata', {
          p_table_name: 'pm_histories',
          p_record_id: res.id,
          p_operational_date: effOpDate,
          p_shift_code: effShiftCode,
          p_pic_technician_ids: execPicTechIds,
        });

        // Bersihkan baris DRAFT yang baru saja dilanjutkan agar tidak menggantung di ShiftDraftBanner
        if (
          route.draftId &&
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(route.draftId)
        ) {
          await supabase
            .from('pm_histories')
            .delete()
            .eq('id', route.draftId)
            .eq('status', 'DRAFT');
        }

        qc.invalidateQueries({ queryKey: ['shift_drafts_banner'] });
        qc.invalidateQueries({ queryKey: ['pm_histories'] });
      }

      setFormDirty(false);
      setSubmitResult({
        history_code: res.history_code,
        hasil: res.hasil,
        no_wo: res.no_wo || '',
      });
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Gagal menyimpan eksekusi Checklist PM.');
    }
  };

  const ngCount = answers.filter((a) => a.status === 'NG').length;
  const okCount = answers.filter((a) => a.status === 'OK').length;
  const roomDisplay = resolvedAsset
    ? [
        resolvedAsset.master_rooms?.room_code ||
          (resolvedAsset.room_code && resolvedAsset.room_code !== 'RM00'
            ? resolvedAsset.room_code
            : ''),
        resolvedAsset.master_rooms?.room_name || '',
      ]
        .filter(Boolean)
        .join(' · ')
    : '';

  return (
    <div className="min-h-dvh h-dvh w-full overflow-y-auto bg-[#07080B] text-[#F8FAFC] flex flex-col lenis-scroller">
      {/* Shift Gate Modal (Single-Account Shift Protection + Overlap Switcher + Hard Cutoff) */}
      <ShiftGateModal />

      {/* Top Sticky Bar Standalone Checklist */}
      <header className="sticky top-0 z-30 bg-[#080A0E]/95 backdrop-blur-md border-b border-white/[0.08] px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-[#D4AF37]/15 border border-[#D4AF37]/40 text-[#F3DC99] flex items-center justify-center shrink-0">
            <FlaticonIcon name="clipboard-list-check" variant="sr" size="md" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-medium text-[#E8C670]">
                Checklist Lapangan PM · Tab Independen
              </span>
              {resolvedAsset?.asset_code && (
                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#141821] border border-white/[0.08] text-[#CBD5E1]">
                  {resolvedAsset.asset_code}
                </span>
              )}
            </div>
            <h1 className="text-sm font-semibold text-[#F8FAFC] truncate">
              {execMesin || resolvedAsset?.asset_name || 'Memuat mesin...'}
            </h1>
          </div>
        </div>

        {/* Indikator Shift Aktif & Kontrol Cepat */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0f172a] border border-white/[0.08] text-[11px] font-mono tabular-nums text-[#cbd5e1]">
            <span className="text-[#38bdf8] font-bold">
              {activeShiftCode ? activeShiftCode.replace('_', ' ') : 'SHIFT -'}
            </span>
            <span className="text-[#64748b]">·</span>
            <span>{operationalDate || wibDate}</span>
            <span className="text-[#64748b]">·</span>
            <span className="text-[#f59e0b] font-semibold">{serverWibTimeFull} WIB</span>
          </div>

          <button
            type="button"
            onClick={() => openTeamModal(true)}
            className="luxury-tactile h-8 px-2.5 rounded-lg border bg-[#0E1117] border-[#38bdf8]/35 text-[#38bdf8] hover:bg-[#141821] flex items-center gap-1.5 cursor-pointer text-[11px] font-semibold"
          >
            <FlaticonIcon name="users" size="sm" />
            <span>Tim Shift ({activeTechnicians.length})</span>
          </button>

          {isInOverlapWindow && (
            <button
              type="button"
              onClick={openShiftSwitchModal}
              className="luxury-tactile h-8 px-2.5 rounded-lg border bg-[#f59e0b]/20 border-[#f59e0b]/60 text-[#f59e0b] hover:bg-[#f59e0b]/30 flex items-center gap-1.5 cursor-pointer text-[11px] font-bold"
            >
              <FlaticonIcon name="clock" variant="sr" size="sm" />
              <span>Ganti Shift</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-6 py-5 pb-16 space-y-4">
        {loadingAssets || loadingPlans || loadingTemplates ? (
          <div className="space-y-3">
            <SkeletonCard />
            <SkeletonCard />
          </div>
        ) : !canOperate ? (
          <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-6 text-center space-y-2">
            <h2 className="text-base font-semibold text-[#F8FAFC]">Mode Hanya Baca</h2>
            <p className="text-xs text-[#A1A1AA]">
              Role akun Anda ({currentUser?.role}) tidak memiliki izin mengisi Checklist Lapangan PM.
            </p>
          </div>
        ) : submitResult ? (
          <div className="bg-[#0E1117] rounded-2xl border border-emerald-500/35 p-6 sm:p-8 text-center space-y-4 shadow-[var(--shadow-luxury-card)]">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-400 flex items-center justify-center">
              <FlaticonIcon name="check-circle" variant="sr" size="2xl" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-lg font-semibold text-[#F8FAFC]">
                Checklist PM Berhasil Disimpan
              </h2>
              <p className="text-xs text-[#A1A1AA]">
                Mesin <strong className="text-[#F8FAFC]">{execMesin}</strong> · Kode Riwayat{' '}
                <span className="font-mono font-semibold text-[#E8C670]">
                  {submitResult.history_code}
                </span>
              </p>
              <div className="flex items-center justify-center gap-2 pt-1">
                <StatusBadge
                  tone={submitResult.hasil === 'Normal' ? 'normal' : 'kritis'}
                  dot
                  label={submitResult.hasil}
                />
                {submitResult.no_wo && (
                  <StatusBadge tone="waspada" dot label={`Auto-WO: ${submitResult.no_wo}`} />
                )}
              </div>
            </div>
            <p className="text-[11px] text-[#71717A]">
              Jadwal Bulanan &amp; Outstanding PM di tab utama otomatis tersinkron secara real-time.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
              <TactileButton
                variant="gold"
                onClick={() => window.close()}
                icon="cross-small"
                className="px-5 py-2.5 text-xs"
              >
                Tutup Tab Ini
              </TactileButton>
              <TactileButton
                variant="obsidian"
                onClick={() => {
                  window.location.href = '/';
                }}
                icon="dashboard-panel"
                className="px-4 py-2.5 text-xs"
              >
                Buka Workspace Utama
              </TactileButton>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Banner Info Mesin & Target Jadwal */}
            <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 sm:p-5 space-y-3 shadow-[var(--shadow-luxury-card)]">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge tone="gold" dot label={execFreq} />
                    <span className="text-xs text-[#A1A1AA]">{execLokasi}</span>
                    {roomDisplay && (
                      <>
                        <span className="text-[#52525B]">·</span>
                        <span className="text-xs text-[#E4E4E7]">Ruangan: {roomDisplay}</span>
                      </>
                    )}
                  </div>
                  <h2 className="text-base sm:text-lg font-semibold text-[#F8FAFC]">
                    {execMesin || 'Mesin / Equipment'}
                  </h2>
                  {route.targetDate && (
                    <p className="text-xs text-[#A1A1AA]">
                      Target jadwal rencana:{' '}
                      <strong className="text-[#F3DC99] font-mono tabular-nums">
                        {formatShortDateId(route.targetDate)}
                      </strong>
                    </p>
                  )}
                </div>

                <label className="flex items-center gap-2 text-xs font-medium text-[#FCD34D] bg-[#141821] px-3 py-2 rounded-xl border border-white/[0.08] cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={autoWoOnNg}
                    onChange={(e) => setAutoWoOnNg(e.target.checked)}
                    className="accent-[#D4AF37]"
                  />
                  Auto-WO jika ada temuan NG
                </label>
              </div>

              {draftNotice && (
                <div className="bg-amber-500/10 border border-amber-500/35 rounded-xl px-3.5 py-2 text-xs text-amber-200 flex items-center justify-between gap-2">
                  <span>{draftNotice}</span>
                  <button
                    type="button"
                    onClick={() => setDraftNotice(null)}
                    className="text-amber-300 hover:text-white cursor-pointer"
                  >
                    <FlaticonIcon name="cross-small" size="xs" />
                  </button>
                </div>
              )}

              {/* Parameter Pelaksanaan */}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-2 border-t border-white/[0.07]">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-[#A1A1AA] mb-1">
                    Mesin / Equipment *
                  </label>
                  <input
                    type="text"
                    required
                    value={execMesin}
                    readOnly={Boolean(resolvedAsset)}
                    onChange={(e) => {
                      setExecMesin(e.target.value);
                      setFormDirty(true);
                    }}
                    className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#A1A1AA] mb-1">
                    Frekuensi PM
                  </label>
                  <select
                    value={execFreq}
                    onChange={(e) => {
                      setExecFreq(e.target.value as PmFrequency);
                      setFormDirty(true);
                    }}
                    className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                  >
                    {FULL_FREQUENCIES.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#A1A1AA] mb-1">
                    Tanggal Pelaksanaan
                  </label>
                  <input
                    type="date"
                    required
                    value={execDate || operationalDate || wibDate}
                    onChange={(e) => {
                      setExecDate(e.target.value);
                      setFormDirty(true);
                    }}
                    className="luxury-input w-full px-3 py-2 rounded-xl text-xs tabular-nums"
                  />
                </div>
              </div>

              {/* Shift fallback bila shift session belum aktif */}
              {!activeShiftCode && (
                <div className="max-w-xs">
                  <label className="block text-[11px] font-semibold text-[#A1A1AA] mb-1">
                    Shift Pelaksanaan
                  </label>
                  <select
                    value={execShift}
                    onChange={(e) => setExecShift(Number(e.target.value))}
                    className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                  >
                    <option value={1}>Shift 1</option>
                    <option value={2}>Shift 2</option>
                    <option value={3}>Shift 3</option>
                  </select>
                </div>
              )}

              <ShiftTechnicianSelector
                mode="multi"
                required
                label="Teknisi Pelaksana PM (Tim Shift Aktif)"
                value={execPicTechIds}
                onChange={(ids, techs) => {
                  setExecPicTechIds(ids);
                  setExecTek1(techs[0]?.nama || '');
                  setExecTek2(techs[1]?.nama || '');
                  setExecTek3(techs[2]?.nama || '');
                  setFormDirty(true);
                }}
                helperText="Pilih minimal 1 teknisi atau klik 'Pilih Semua Tim Shift'."
              />
            </div>

            {/* Daftar Item Checklist */}
            <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 sm:p-5 space-y-3 shadow-[var(--shadow-luxury-card)]">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
                <h3 className="text-sm font-semibold text-[#F8FAFC]">
                  Item Pengecekan Lapangan ({answers.length})
                </h3>
                <div className="flex items-center gap-2 text-xs tabular-nums">
                  <span className="px-2 py-0.5 rounded-md mieruka-pill-normal font-semibold">
                    OK: {okCount}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-md font-semibold ${
                      ngCount > 0 ? 'mieruka-pill-kritis' : 'bg-[#141821] text-[#71717A] border border-white/[0.08]'
                    }`}
                  >
                    NG: {ngCount}
                  </span>
                </div>
              </div>

              <div className="space-y-2.5">
                {answers.map((ans, idx) => (
                  <div
                    key={`${ans.kode}-${idx}`}
                    className={`p-3.5 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                      ans.status === 'NG'
                        ? 'bg-red-500/10 border-red-500/35'
                        : 'bg-[#141821] border-white/[0.08]'
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-2">
                      <p className="text-xs font-semibold text-[#F8FAFC]">
                        <span className="font-mono text-[#E8C670] mr-2">{ans.kode}</span>
                        {ans.pertanyaan}
                      </p>
                      <div className="flex flex-col sm:flex-row gap-2">
                        {ans.tipe === 'angka' && (
                          <div className="flex items-center gap-1.5 sm:w-44">
                            <input
                              type="number"
                              step="any"
                              value={ans.nilai || ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                updateAnswers((prev) =>
                                  prev.map((x, i) => (i === idx ? { ...x, nilai: val } : x))
                                );
                                setFormDirty(true);
                              }}
                              placeholder="Nilai ukur"
                              className="luxury-input w-full px-2.5 py-1.5 rounded-lg text-xs tabular-nums"
                            />
                            {ans.satuan && (
                              <span className="text-[11px] text-[#A1A1AA] shrink-0">
                                {ans.satuan}
                              </span>
                            )}
                          </div>
                        )}
                        <input
                          type="text"
                          value={ans.catatan || ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateAnswers((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, catatan: val } : x))
                            );
                            setFormDirty(true);
                          }}
                          placeholder="Catatan / keterangan temuan..."
                          className="luxury-input flex-1 px-2.5 py-1.5 rounded-lg text-xs"
                        />
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          updateAnswers((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, status: 'OK' } : x))
                          );
                          setFormDirty(true);
                        }}
                        className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer border ${
                          ans.status === 'OK'
                            ? 'mieruka-pill-normal'
                            : 'bg-[#0B0D12] border-white/[0.08] text-[#A1A1AA]'
                        }`}
                      >
                        OK
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          updateAnswers((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, status: 'NG' } : x))
                          );
                          setFormDirty(true);
                        }}
                        className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer border ${
                          ans.status === 'NG'
                            ? 'mieruka-pill-kritis'
                            : 'bg-[#0B0D12] border-white/[0.08] text-[#A1A1AA]'
                        }`}
                      >
                        NG
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Catatan & Foto + Tombol Aksi */}
            <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 sm:p-5 space-y-4 shadow-[var(--shadow-luxury-card)]">
              <div>
                <label className="block text-[11px] font-semibold text-[#A1A1AA] mb-1">
                  Catatan Keseluruhan PM
                </label>
                <textarea
                  rows={2}
                  value={execCatatan}
                  onChange={(e) => {
                    setExecCatatan(e.target.value);
                    setFormDirty(true);
                  }}
                  placeholder="Ringkasan kondisi mesin atau tindak lanjut..."
                  className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                />
              </div>

              <ImageFileUploader
                label="Unggah Foto Temuan / Kondisi PM"
                filePrefix="pm_foto"
                currentUrl={execFotoUrl}
                onUploaded={(r) => {
                  setExecFotoPath(r.storagePath);
                  setExecFotoUrl(r.publicUrl);
                  setFormDirty(true);
                }}
              />

              <div className="pt-2 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
                <TactileButton
                  type="button"
                  variant="obsidian"
                  disabled={savingDraft || submitPm.isPending}
                  onClick={handleManualSaveDraft}
                  icon="clock"
                  className="px-4 py-2.5 text-xs"
                >
                  {savingDraft ? 'Menyimpan Draft...' : 'Simpan Draft Shift'}
                </TactileButton>

                <TactileButton
                  type="submit"
                  variant="gold"
                  disabled={submitPm.isPending}
                  icon="disk"
                  iconVariant="sr"
                  className="px-5 py-2.5 text-xs"
                >
                  {submitPm.isPending ? 'Menyimpan Eksekusi PM...' : 'Simpan Eksekusi PM'}
                </TactileButton>
              </div>
            </div>
          </form>
        )}
      </main>
    </div>
  );
};
