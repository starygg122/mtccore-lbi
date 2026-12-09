import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { useQueryClient } from '@tanstack/react-query';
import { WorkspaceTab, useTabStore } from '../../stores/useTabStore';
import {
  shiftCodeToNumber,
  shiftNumberToCode,
  useShiftSessionStore,
} from '../../store/useShiftSessionStore';
import { ShiftTechnicianSelector } from '../../components/shift/ShiftTechnicianSelector';
import { verifyTechnicianSecurityBeforeSave } from '../../hooks/useSecurityGuard';
import { supabase } from '../../lib/supabase';
import { isAdminOrSuper, isOperationalRole } from '../../lib/rbac';
import { useAssets } from '../../hooks/useCmmsQueries';
import { useMasterAssetsWithSpecs } from '../../hooks/useMasterDatabaseQueries';
import { useServerTime } from '../../hooks/useServerTime';
import { formatDateIdStandard, formatMonthYearId } from '../../lib/dateFormat';
import {
  PmChecklistAnswer,
  PmFrequency,
  PmHistoryRecord,
  PmPlanRecord,
  usePmChecklistTemplates,
  usePmHistories,
  usePmPlans,
  usePmScheduleRevisions,
  useSavePmChecklistTemplate,
  useSavePmPlan,
  useSavePmRevision,
  useSubmitPmExecution,
} from '../../hooks/useMaintenanceQueries';
import { SecondarySidebar, SecBarItem } from '../../components/layout/SecondarySidebar';
import { SlideOverLayer } from '../../components/layout/SlideOverLayer';
import { VirtualTable, VirtualColumn } from '../../components/ui/VirtualTable';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { ImageFileUploader } from '../../components/ui/ImageFileUploader';
import { AnnouncementsBanner } from '../../components/maintenance/AnnouncementsBanner';
import { PmScheduleQrPrintModal } from './PmScheduleQrPrintModal';
import { PmMonthlyScheduleView } from './PmMonthlyScheduleView';

interface Props {
  parentTab: WorkspaceTab;
}

type PmSecView =
  | 'monthly_schedule'
  | 'schedule'
  | 'outstanding'
  | 'checksheet'
  | 'history'
  | 'revision'
  | 'setting';

const FREQUENCIES: PmFrequency[] = [
  'Harian',
  'Mingguan',
  '2 Mingguan',
  'Bulanan',
  '2 Bulanan',
  '3 Bulanan',
  '6 Bulanan',
  'Tahunan',
];

export const PreventivePmModule: React.FC<Props> = ({ parentTab }) => {
  const qc = useQueryClient();
  const { currentUser, setTabDirty, openTab, setPendingAssetCardId } = useTabStore();
  const sessionShiftCode = useShiftSessionStore((s) => s.activeShiftCode);
  const sessionOpDate = useShiftSessionStore((s) => s.operationalDate);
  const allMasterTechnicians = useShiftSessionStore((s) => s.allMasterTechnicians);
  const pendingDraftToResume = useShiftSessionStore((s) => s.pendingDraftToResume);
  const setPendingDraftToResume = useShiftSessionStore((s) => s.setPendingDraftToResume);
  const registerDraftSaver = useShiftSessionStore((s) => s.registerDraftSaver);
  const unregisterDraftSaver = useShiftSessionStore((s) => s.unregisterDraftSaver);

  const canOperate = isOperationalRole(currentUser?.role);
  const canManage = isAdminOrSuper(currentUser?.role);
  const { wibDate } = useServerTime(60_000);

  const { data: plans = [], isLoading: loadingPlans } = usePmPlans();
  const { data: histories = [], isLoading: loadingHistories } = usePmHistories();
  const { data: templates = [] } = usePmChecklistTemplates();
  const { data: revisions = [] } = usePmScheduleRevisions();
  const { data: assets = [] } = useAssets();
  const { data: masterAssetsFull = [], isLoading: loadingMasterAssets } = useMasterAssetsWithSpecs();

  const savePlan = useSavePmPlan();
  const saveTemplate = useSavePmChecklistTemplate();
  const submitPm = useSubmitPmExecution();
  const saveRevision = useSavePmRevision();

  const [secView, setSecView] = useState<PmSecView>(() =>
    parentTab.moduleKey === 'pm_checklist' ? 'checksheet' : 'monthly_schedule'
  );
  const [secCollapsed, setSecCollapsed] = useState(false);
  const [monthlyReorderDirty, setMonthlyReorderDirty] = useState(false);

  // Filters
  const [freqFilter, setFreqFilter] = useState<'all' | PmFrequency>('all');
  const [lokasiFilter, setLokasiFilter] = useState<string>('Semua Lokasi');
  const [qrPrintOpen, setQrPrintOpen] = useState(false);

  // Checksheet Execution State
  const [selectedPlanId, setSelectedPlanId] = useState('');
  const [execMesin, setExecMesin] = useState('');
  const [execLokasi, setExecLokasi] = useState('Mesin LBI 1');
  const [execAssetId, setExecAssetId] = useState('');
  const [execFreq, setExecFreq] = useState<PmFrequency>('Bulanan');
  const [execShift, setExecShift] = useState(1);
  const [execPicTechIds, setExecPicTechIds] = useState<string[]>([]);
  const [execTek1, setExecTek1] = useState('');
  const [execTek2, setExecTek2] = useState('');
  const [execTek3, setExecTek3] = useState('');
  const [execCatatan, setExecCatatan] = useState('');
  const [execFotoPath, setExecFotoPath] = useState('');
  const [execFotoUrl, setExecFotoUrl] = useState('');
  const [autoWoOnNg, setAutoWoOnNg] = useState(true);
  const [answers, setAnswers] = useState<PmChecklistAnswer[]>([]);
  const [formDirty, setFormDirty] = useState(false);

  // Revision Form
  const [revMesin, setRevMesin] = useState('');
  const [revLokasi, setRevLokasi] = useState('Mesin LBI 1');
  const [revFreq, setRevFreq] = useState<PmFrequency>('Bulanan');
  const [revTglJendela, setRevTglJendela] = useState(() => wibDate);
  const [revTglBaru, setRevTglBaru] = useState(() => wibDate);
  const [revAlasan, setRevAlasan] = useState('');

  // Setting Plan & Checklist Drawer
  const [planDrawerOpen, setPlanDrawerOpen] = useState(false);
  const [planForm, setPlanForm] = useState<Partial<PmPlanRecord>>({
    lokasi: 'Mesin LBI 1',
    mesin: '',
    frekuensi: 'Bulanan',
    hari_pelaksanaan: 'Senin',
    catatan: '',
    is_active: true,
  });
  const [tplMesinKunci, setTplMesinKunci] = useState('');
  const [tplPertanyaan, setTplPertanyaan] = useState('');
  const [tplTipe, setTplTipe] = useState<'ok_ng' | 'angka' | 'teks'>('ok_ng');
  const [tplSatuan, setTplSatuan] = useState('');

  useEffect(() => {
    setTabDirty(parentTab.id, formDirty || monthlyReorderDirty);
  }, [formDirty, monthlyReorderDirty, parentTab.id, setTabDirty]);

  const currentPeriod = wibDate.slice(0, 7);

  const filteredPlans = useMemo(() => {
    return plans.filter((p) => {
      if (!p.is_active) return false;
      if (freqFilter !== 'all' && p.frekuensi !== freqFilter) return false;
      if (lokasiFilter !== 'Semua Lokasi' && p.lokasi !== lokasiFilter) return false;
      return true;
    });
  }, [plans, freqFilter, lokasiFilter]);

  const outstandingAssets = useMemo(() => {
    const doneThisMonth = new Set(
      histories
        .filter((h) => h.masuk_periode === currentPeriod || h.tanggal.startsWith(currentPeriod))
        .map((h) => h.mesin.toLowerCase())
    );
    return assets.filter(
      (a) =>
        a.ikut_pm !== false &&
        a.status !== 'Disposed' &&
        !doneThisMonth.has(a.asset_code.toLowerCase()) &&
        !doneThisMonth.has(a.asset_name.toLowerCase())
    );
  }, [assets, histories, currentPeriod]);

  const pendingRevisions = revisions.filter((r) => r.status_manual === 'Menunggu Persetujuan').length;

  const secItems: SecBarItem[] = [
    {
      id: 'monthly_schedule',
      label: 'Jadwal Bulanan',
      icon: 'calendar-check',
      badge: masterAssetsFull.filter((a) => a.status !== 'Disposed').length,
      badgeTone: 'gold',
    },
    { id: 'schedule', label: 'Daftar Plan & QR A4', icon: 'qrcode', badge: filteredPlans.length },
    {
      id: 'outstanding',
      label: 'Outstanding PM',
      icon: 'triangle-warning',
      badge: outstandingAssets.length,
      badgeTone: outstandingAssets.length > 0 ? 'waspada' : 'normal',
    },
    { id: 'checksheet', label: 'Checksheet Lapangan', icon: 'clipboard-list-check', disabled: !canOperate },
    { id: 'history', label: 'History PM', icon: 'list', badge: histories.length },
    {
      id: 'revision',
      label: 'Revisi Jadwal',
      icon: 'edit',
      badge: pendingRevisions > 0 ? pendingRevisions : revisions.length,
      badgeTone: pendingRevisions > 0 ? 'waspada' : 'neutral',
    },
    { id: 'setting', label: 'Setting & Impor PM', icon: 'settings-sliders', disabled: !canManage },
  ];

  const loadChecklistForMachine = (mesinKey: string) => {
    const matching = templates.filter(
      (t) => t.is_active && t.mesin_kunci.toLowerCase() === mesinKey.toLowerCase()
    );
    if (matching.length > 0) {
      setAnswers(
        matching.map((t) => ({
          kode: t.kode,
          pertanyaan: t.pertanyaan,
          tipe: t.tipe,
          satuan: t.satuan,
          status: 'OK',
          nilai: '',
          catatan: '',
        }))
      );
    } else {
      setAnswers([
        { kode: 'STD-01', pertanyaan: 'Kondisi kebersihan & pelumasan mesin', tipe: 'ok_ng', satuan: '', status: 'OK' },
        { kode: 'STD-02', pertanyaan: 'Getaran, suara abnormal & suhu motor/bearing', tipe: 'ok_ng', satuan: '', status: 'OK' },
        { kode: 'STD-03', pertanyaan: 'Kekencangan baut, belt, rantai & safety guard', tipe: 'ok_ng', satuan: '', status: 'OK' },
      ]);
    }
  };

  const handleSelectPlan = (planId: string) => {
    setSelectedPlanId(planId);
    const plan = plans.find((p) => p.id === planId);
    if (plan) {
      setExecMesin(plan.mesin);
      setExecLokasi(plan.lokasi);
      setExecAssetId(plan.asset_id || '');
      setExecFreq(plan.frekuensi);
      loadChecklistForMachine(plan.mesin);
      setFormDirty(true);
    }
  };

  const handleSubmitChecksheet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canOperate || !execMesin.trim()) return;
    if (!(await verifyTechnicianSecurityBeforeSave())) {
      return;
    }
    const effShift = sessionShiftCode ? shiftCodeToNumber(sessionShiftCode) : execShift;
    const effOpDate = sessionOpDate || wibDate;
    const effShiftCode = sessionShiftCode || shiftNumberToCode(effShift);

    try {
      const res = await submitPm.mutateAsync({
        plan_id: selectedPlanId || null,
        asset_id: execAssetId || null,
        lokasi: execLokasi,
        mesin: execMesin,
        tanggal: effOpDate,
        shift: effShift,
        teknisi_1: execTek1 || currentUser?.full_name || 'Teknisi',
        teknisi_2: execTek2,
        teknisi_3: execTek3,
        frekuensi: execFreq,
        masuk_periode: currentPeriod,
        catatan: execCatatan,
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
        qc.invalidateQueries({ queryKey: ['shift_drafts_banner'] });
      }

      setFormDirty(false);
      setExecCatatan('');
      setExecFotoPath('');
      setExecFotoUrl('');
      setExecPicTechIds([]);
      alert(
        res.no_wo
          ? `PM ${res.history_code} tersimpan dengan temuan NG! Auto-WO ${res.no_wo} telah dibuat.`
          : `PM ${res.history_code} berhasil disimpan (${res.hasil}).`
      );
      setSecView('history');
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Gagal menyimpan eksekusi PM.');
    }
  };

  const savePmDraftOnCutoff = useCallback(async () => {
    if (!canOperate || !formDirty) return;
    if (!execMesin.trim() && answers.length === 0 && execPicTechIds.length === 0) return;
    const effOpDate = sessionOpDate || wibDate;
    const effShiftCode = sessionShiftCode || shiftNumberToCode(execShift);
    await supabase.rpc('rpc_save_operational_draft', {
      p_modul: 'pm_histories',
      p_operational_date: effOpDate,
      p_shift_code: effShiftCode,
      p_title: execMesin.trim() || 'Draft PM Auto-Cutoff',
      p_pic_technician_ids: execPicTechIds,
      p_draft_payload: {
        selectedPlanId,
        execMesin,
        execLokasi,
        execAssetId,
        execFreq,
        execPicTechIds,
        execCatatan,
        answers,
      },
    });
    qc.invalidateQueries({ queryKey: ['pm_histories'] });
    qc.invalidateQueries({ queryKey: ['shift_drafts_banner'] });
  }, [
    answers,
    canOperate,
    execAssetId,
    execCatatan,
    execFreq,
    execLokasi,
    execMesin,
    execPicTechIds,
    execShift,
    formDirty,
    qc,
    selectedPlanId,
    sessionOpDate,
    sessionShiftCode,
    wibDate,
  ]);

  useEffect(() => {
    registerDraftSaver('pm-checksheet', savePmDraftOnCutoff);
    return () => unregisterDraftSaver('pm-checksheet');
  }, [registerDraftSaver, savePmDraftOnCutoff, unregisterDraftSaver]);

  useEffect(() => {
    if (pendingDraftToResume && pendingDraftToResume.module === 'pm') {
      const dp = pendingDraftToResume.draft_payload as Record<string, unknown>;
      if (typeof dp.selectedPlanId === 'string') setSelectedPlanId(dp.selectedPlanId);
      if (typeof dp.execMesin === 'string') setExecMesin(dp.execMesin);
      if (typeof dp.execLokasi === 'string') setExecLokasi(dp.execLokasi);
      if (typeof dp.execAssetId === 'string') setExecAssetId(dp.execAssetId);
      if (typeof dp.execFreq === 'string') setExecFreq(dp.execFreq as PmFrequency);
      if (typeof dp.execCatatan === 'string') setExecCatatan(dp.execCatatan);
      if (Array.isArray(dp.answers)) setAnswers(dp.answers as PmChecklistAnswer[]);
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
      setSecView('checksheet');
      setFormDirty(true);
      setPendingDraftToResume(null);
    }
  }, [allMasterTechnicians, pendingDraftToResume, setPendingDraftToResume]);

  const handleExportPmExcel = () => {
    const rows = histories.map((h) => ({
      Kode: h.history_code,
      Tanggal: h.tanggal,
      Periode: h.masuk_periode,
      Lokasi: h.lokasi,
      Mesin: h.mesin,
      Frekuensi: h.frekuensi,
      Teknisi: [h.teknisi_1, h.teknisi_2, h.teknisi_3].filter(Boolean).join(', '),
      Hasil: h.hasil,
      'No WO': h.no_wo || '-',
      Catatan: h.catatan,
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'PM_History');
    XLSX.writeFile(wb, `MTCCore_PM_History_${wibDate}.xlsx`);
  };

  const historyColumns: VirtualColumn<PmHistoryRecord>[] = [
    {
      key: 'code',
      header: 'Kode PM',
      width: '115px',
      render: (h) => <span className="font-mono font-semibold text-[#E8C670]">{h.history_code}</span>,
    },
    {
      key: 'tanggal',
      header: 'Tanggal / Periode',
      width: '130px',
      render: (h) => (
        <div>
          <span className="font-mono text-[#F8FAFC] tabular-nums">{formatDateIdStandard(h.tanggal)}</span>
          <span className="block text-[11px] text-[#71717A]">{h.frekuensi}</span>
        </div>
      ),
    },
    {
      key: 'mesin',
      header: 'Mesin & Lokasi',
      render: (h) => (
        <div>
          <p className="font-semibold text-[#F8FAFC]">{h.mesin}</p>
          <p className="text-[11px] text-[#A1A1AA]">{h.lokasi}</p>
        </div>
      ),
    },
    {
      key: 'tek',
      header: 'Teknisi',
      width: '150px',
      render: (h) => (
        <span className="text-[#E4E4E7]">
          {[h.teknisi_1, h.teknisi_2, h.teknisi_3].filter(Boolean).join(', ')}
        </span>
      ),
    },
    {
      key: 'hasil',
      header: 'Hasil / Auto-WO',
      width: '170px',
      render: (h) => (
        <div className="space-y-1">
          {h.status === 'DRAFT' && (
            <StatusBadge tone="waspada" dot label="DRAFT (Belum Lengkap)" />
          )}
          <StatusBadge
            tone={h.hasil === 'Normal' ? 'normal' : 'kritis'}
            dot
            label={h.hasil}
          />
          {h.no_wo && (
            <span className="block font-mono text-[10px] text-[#FCD34D]">WO: {h.no_wo}</span>
          )}
          {!canManage &&
            h.status === 'DRAFT' &&
            (h.shift_code || shiftNumberToCode(h.shift)) !== sessionShiftCode && (
              <span className="block text-[10px] text-[#94a3b8]">Read-Only (Shift Lain)</span>
            )}
        </div>
      ),
    },
  ];

  return (
    <div className="w-full px-3 sm:px-5 lg:px-6 py-4 sm:py-5 pb-20 space-y-4">
      <AnnouncementsBanner />

      <div className="flex flex-col lg:flex-row gap-4 items-start">
        <SecondarySidebar
          title="Preventive (PM)"
          subtitle="Jadwal & Checksheet"
          items={secItems}
          activeItemId={secView}
          onSelect={(id) => setSecView(id as PmSecView)}
          collapsed={secCollapsed}
          onToggleCollapse={() => setSecCollapsed((c) => !c)}
        />

        <div className="flex-1 min-w-0 w-full space-y-4 @container">
          {/* 0. JADWAL BULANAN (MATRIKS KALENDER, KARTU PM, ATUR URUTAN, CETAK & EXPORT) */}
          {secView === 'monthly_schedule' && (
            <PmMonthlyScheduleView
              assets={masterAssetsFull}
              loadingAssets={loadingMasterAssets}
              plans={plans}
              revisions={revisions}
              fallbackHistories={histories}
              wibDate={wibDate}
              canOperate={canOperate}
              canManage={canManage}
              onDirtyChange={setMonthlyReorderDirty}
              onInputPmFromCard={({ assetId, assetCode, assetName, lokasi, planId, frekuensi }) => {
                setSelectedPlanId(planId || '');
                setExecAssetId(assetId);
                setExecMesin(assetName);
                setExecLokasi(lokasi || 'Mesin LBI 1');
                setExecFreq(frekuensi || 'Bulanan');
                loadChecklistForMachine(assetCode || assetName);
                setFormDirty(true);
                setSecView('checksheet');
              }}
              onOpenCmmsCard={(assetId) => {
                setPendingAssetCardId(assetId);
                openTab({
                  id: 'tab-master-asset',
                  moduleKey: 'master_asset',
                  title: '6. Alat / Mesin',
                });
              }}
            />
          )}

          {/* 1. DAFTAR PLAN & QR A4 */}
          {secView === 'schedule' && (
            <div className="space-y-4">
              <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={freqFilter}
                    onChange={(e) => setFreqFilter(e.target.value as 'all' | PmFrequency)}
                    className="luxury-input px-3 py-2 rounded-xl text-xs"
                  >
                    <option value="all">Semua Frekuensi ({plans.length})</option>
                    {FREQUENCIES.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                  <select
                    value={lokasiFilter}
                    onChange={(e) => setLokasiFilter(e.target.value)}
                    className="luxury-input px-3 py-2 rounded-xl text-xs"
                  >
                    <option value="Semua Lokasi">Semua Lokasi</option>
                    <option value="Mesin LBI 1">Mesin LBI 1</option>
                    <option value="Mesin LBI 2">Mesin LBI 2</option>
                    <option value="Fac & Utl LBI 1">Fac &amp; Utl LBI 1</option>
                    <option value="Fac & Utl LBI 2">Fac &amp; Utl LBI 2</option>
                  </select>
                </div>

                <TactileButton
                  variant="gold"
                  onClick={() => setQrPrintOpen(true)}
                  icon="qrcode"
                  iconVariant="sr"
                  className="px-4 py-2 text-xs"
                >
                  Cetak QR Jadwal Bulanan (A4)
                </TactileButton>
              </div>

              <div className="grid grid-cols-1 @lg:grid-cols-2 @3xl:grid-cols-3 gap-3">
                {loadingPlans ? (
                  <p className="text-xs text-[#A1A1AA]">Memuat jadwal PM...</p>
                ) : filteredPlans.length === 0 ? (
                  <div className="col-span-full bg-[#0E1117] rounded-2xl border border-white/[0.08] p-8 text-center text-xs text-[#71717A]">
                    Belum ada rencana PM pada filter ini. Tambahkan di menu Setting &amp; Impor PM.
                  </div>
                ) : (
                  filteredPlans.map((p) => (
                    <div
                      key={p.id}
                      className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 space-y-2.5 shadow-[var(--shadow-luxury-card)]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold text-[#E8C670]">
                          {p.plan_code}
                        </span>
                        <StatusBadge tone="gold" icon={false} label={p.frekuensi} />
                      </div>
                      <h4 className="text-xs font-semibold text-[#F8FAFC]">{p.mesin}</h4>
                      <p className="text-[11px] text-[#A1A1AA]">
                        {p.lokasi} · Jadwal: {p.hari_pelaksanaan || '-'}
                      </p>
                      {canOperate && (
                        <TactileButton
                          variant="obsidian"
                          onClick={() => {
                            handleSelectPlan(p.id);
                            setSecView('checksheet');
                          }}
                          icon="clipboard-list-check"
                          className="w-full py-1.5 text-xs"
                        >
                          Isi Checksheet PM
                        </TactileButton>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* 2. OUTSTANDING PM */}
          {secView === 'outstanding' && (
            <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[#F8FAFC]">
                    Outstanding PM Periode {formatMonthYearId(currentPeriod)}
                  </h3>
                  <p className="text-xs text-[#A1A1AA]">
                    Daftar mesin aktif (`ikut_pm = true`) yang belum memiliki catatan PM di bulan berjalan.
                  </p>
                </div>
                <StatusBadge
                  tone={outstandingAssets.length > 0 ? 'waspada' : 'normal'}
                  dot
                  label={`${outstandingAssets.length} Mesin`}
                />
              </div>

              <div className="grid grid-cols-1 @lg:grid-cols-2 @3xl:grid-cols-3 gap-2.5">
                {outstandingAssets.slice(0, 60).map((a) => (
                  <div
                    key={a.id}
                    className="bg-[#141821] rounded-xl border border-white/[0.08] p-3 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="font-mono text-xs font-semibold text-[#E8C670]">{a.asset_code}</p>
                      <p className="text-xs font-medium text-[#F8FAFC] truncate">{a.asset_name}</p>
                      <p className="text-[11px] text-[#71717A]">{a.lokasi || a.facility}</p>
                    </div>
                    {canOperate && (
                      <TactileButton
                        variant="gold"
                        onClick={() => {
                          setExecAssetId(a.id);
                          setExecMesin(`${a.asset_code} — ${a.asset_name}`);
                          setExecLokasi(a.lokasi || 'Mesin LBI 1');
                          loadChecklistForMachine(a.asset_code);
                          setSecView('checksheet');
                        }}
                        icon="play"
                        className="px-2.5 py-1 text-[11px] shrink-0"
                      >
                        Kerjakan
                      </TactileButton>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 3. CHECKSHEET LAPANGAN & AUTO-WO TEMUAN NG */}
          {secView === 'checksheet' && (
            <form
              onSubmit={handleSubmitChecksheet}
              className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-5 space-y-4 shadow-[var(--shadow-luxury-card)]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] pb-3">
                <div>
                  <h3 className="text-base font-semibold text-[#F8FAFC]">Checksheet PM Lapangan</h3>
                  <p className="text-xs text-[#A1A1AA]">
                    Setiap item bertanda NG otomatis membuat Work Order perbaikan jika opsi Auto-WO aktif.
                  </p>
                </div>
                <label className="flex items-center gap-2 text-xs font-medium text-[#FCD34D] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoWoOnNg}
                    onChange={(e) => setAutoWoOnNg(e.target.checked)}
                  />
                  Auto-WO jika ada temuan NG
                </label>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
                    Pilih dari Plan PM (Opsional)
                  </label>
                  <select
                    value={selectedPlanId}
                    onChange={(e) => handleSelectPlan(e.target.value)}
                    className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                  >
                    <option value="">-- Pilih Plan PM --</option>
                    {plans.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.plan_code} · {p.mesin} ({p.frekuensi})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
                    Mesin / Equipment *
                  </label>
                  <input
                    type="text"
                    required
                    value={execMesin}
                    onChange={(e) => {
                      setExecMesin(e.target.value);
                      setFormDirty(true);
                    }}
                    placeholder="Kode / Nama Mesin"
                    className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">Frekuensi</label>
                    <select
                      value={execFreq}
                      onChange={(e) => setExecFreq(e.target.value as PmFrequency)}
                      className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                    >
                      {FREQUENCIES.map((f) => (
                        <option key={f} value={f}>
                          {f}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">Shift</label>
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
                </div>
              </div>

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
                helperText="Klik 'Pilih Semua Tim Shift' atau pilih minimal 1 teknisi yang bertugas."
              />

              {answers.length === 0 && (
                <TactileButton
                  variant="obsidian"
                  onClick={() => loadChecklistForMachine(execMesin || 'DEFAULT')}
                  icon="list"
                  className="px-3.5 py-2 text-xs"
                >
                  Muat Item Checklist Standar
                </TactileButton>
              )}

              {answers.length > 0 && (
                <div className="space-y-2">
                  {answers.map((ans, idx) => (
                    <div
                      key={`${ans.kode}-${idx}`}
                      className={`p-3.5 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                        ans.status === 'NG'
                          ? 'bg-red-500/10 border-red-500/35'
                          : 'bg-[#141821] border-white/[0.08]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-[#F8FAFC]">
                          <span className="font-mono text-[#E8C670] mr-2">{ans.kode}</span>
                          {ans.pertanyaan}
                        </p>
                        <input
                          type="text"
                          value={ans.catatan || ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            setAnswers((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, catatan: val } : x))
                            );
                            setFormDirty(true);
                          }}
                          placeholder="Catatan / nilai ukur..."
                          className="luxury-input mt-2 w-full px-2.5 py-1.5 rounded-lg text-xs"
                        />
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setAnswers((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, status: 'OK' } : x))
                            );
                            setFormDirty(true);
                          }}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer border ${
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
                            setAnswers((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, status: 'NG' } : x))
                            );
                            setFormDirty(true);
                          }}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer border ${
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
              )}

              <textarea
                rows={2}
                value={execCatatan}
                onChange={(e) => setExecCatatan(e.target.value)}
                placeholder="Catatan keseluruhan PM..."
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              />

              <ImageFileUploader
                label="Unggah Foto Temuan / Kondisi PM"
                filePrefix="pm_foto"
                currentUrl={execFotoUrl}
                onUploaded={(r) => {
                  setExecFotoPath(r.storagePath);
                  setExecFotoUrl(r.publicUrl);
                }}
              />

              <div className="flex justify-end">
                <TactileButton
                  type="submit"
                  variant="gold"
                  disabled={submitPm.isPending}
                  icon="disk"
                  iconVariant="sr"
                  className="px-5 py-2.5 text-xs"
                >
                  {submitPm.isPending ? 'Menyimpan PM...' : 'Simpan Eksekusi PM'}
                </TactileButton>
              </div>
            </form>
          )}

          {/* 4. HISTORY PM */}
          {secView === 'history' && (
            <div className="space-y-3">
              <div className="flex justify-end">
                <TactileButton
                  variant="obsidian"
                  onClick={handleExportPmExcel}
                  icon="file-excel"
                  iconVariant="sr"
                  className="px-3.5 py-2 text-xs"
                >
                  Ekspor History PM (.xlsx)
                </TactileButton>
              </div>
              <VirtualTable
                data={histories}
                columns={historyColumns}
                getRowKey={(h) => h.id}
                isLoading={loadingHistories}
                emptyIcon="calendar-check"
                emptyTitle="Belum ada riwayat Preventive Maintenance"
              />
            </div>
          )}

          {/* 5. REVISI JADWAL PM */}
          {secView === 'revision' && (
            <div className="grid grid-cols-1 xl:grid-cols-5 gap-4">
              {canOperate && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!revMesin.trim() || !revAlasan.trim()) return;
                    await saveRevision.mutateAsync({
                      lokasi: revLokasi,
                      mesin: revMesin,
                      frekuensi: revFreq,
                      tgl_dalam_jendela: revTglJendela,
                      tgl_revisi: revTglBaru,
                      alasan: revAlasan,
                      diajukan_oleh: currentUser?.full_name || 'Teknisi',
                    });
                    setRevMesin('');
                    setRevAlasan('');
                  }}
                  className="xl:col-span-2 bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 space-y-3 h-fit"
                >
                  <h3 className="text-sm font-semibold text-[#F8FAFC]">Ajukan Revisi Jadwal PM</h3>
                  <input
                    required
                    type="text"
                    value={revMesin}
                    onChange={(e) => setRevMesin(e.target.value)}
                    placeholder="Kode / Nama Mesin"
                    className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={revLokasi}
                      onChange={(e) => setRevLokasi(e.target.value)}
                      className="luxury-input px-3 py-2 rounded-xl text-xs"
                    >
                      <option value="Mesin LBI 1">Mesin LBI 1</option>
                      <option value="Mesin LBI 2">Mesin LBI 2</option>
                      <option value="Fac & Utl LBI 1">Fac &amp; Utl LBI 1</option>
                      <option value="Fac & Utl LBI 2">Fac &amp; Utl LBI 2</option>
                    </select>
                    <select
                      value={revFreq}
                      onChange={(e) => setRevFreq(e.target.value as PmFrequency)}
                      className="luxury-input px-3 py-2 rounded-xl text-xs"
                    >
                      {FREQUENCIES.map((f) => (
                        <option key={f} value={f}>
                          {f}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[11px] text-[#A1A1AA] block mb-1">Tanggal Awal</label>
                      <input
                        type="date"
                        value={revTglJendela}
                        onChange={(e) => setRevTglJendela(e.target.value)}
                        className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-[#A1A1AA] block mb-1">Tanggal Revisi</label>
                      <input
                        type="date"
                        value={revTglBaru}
                        onChange={(e) => setRevTglBaru(e.target.value)}
                        className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                      />
                    </div>
                  </div>
                  <textarea
                    required
                    rows={2}
                    value={revAlasan}
                    onChange={(e) => setRevAlasan(e.target.value)}
                    placeholder="Alasan pergeseran jadwal PM..."
                    className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                  />
                  <TactileButton
                    type="submit"
                    variant="gold"
                    disabled={saveRevision.isPending}
                    icon="plus"
                    className="w-full py-2 text-xs"
                  >
                    Ajukan Revisi
                  </TactileButton>
                </form>
              )}

              <div className="xl:col-span-3 space-y-3">
                {revisions.map((r) => (
                  <div
                    key={r.id}
                    className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-[#E8C670]">
                        {r.revision_code} · {r.mesin}
                      </span>
                      <StatusBadge
                        tone={
                          r.status_manual === 'Disetujui'
                            ? 'normal'
                            : r.status_manual === 'Ditolak'
                            ? 'kritis'
                            : 'waspada'
                        }
                        dot
                        label={r.status_manual}
                      />
                    </div>
                    <p className="text-xs text-[#A1A1AA]">
                      {r.tgl_dalam_jendela} → <strong className="text-[#F8FAFC]">{r.tgl_revisi}</strong> ({r.frekuensi})
                    </p>
                    <p className="text-xs text-[#E4E4E7]">{r.alasan}</p>
                    {canManage && r.status_manual === 'Menunggu Persetujuan' && (
                      <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/[0.06]">
                        <TactileButton
                          variant="danger"
                          onClick={() =>
                            saveRevision.mutate({
                              id: r.id,
                              status_manual: 'Ditolak',
                              disetujui_oleh: currentUser?.full_name || 'Admin',
                            })
                          }
                          className="px-3 py-1 text-xs"
                        >
                          Tolak
                        </TactileButton>
                        <TactileButton
                          variant="emerald"
                          onClick={() =>
                            saveRevision.mutate({
                              id: r.id,
                              status_manual: 'Disetujui',
                              disetujui_oleh: currentUser?.full_name || 'Admin',
                            })
                          }
                          className="px-3 py-1 text-xs"
                        >
                          Setujui
                        </TactileButton>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 6. SETTING PM & CHECKLIST TEMPLATE */}
          {secView === 'setting' && canManage && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-[#F8FAFC]">Master Rencana PM ({plans.length})</h3>
                  <TactileButton
                    variant="gold"
                    onClick={() => setPlanDrawerOpen(true)}
                    icon="plus"
                    className="px-3 py-1.5 text-xs"
                  >
                    Tambah Plan PM
                  </TactileButton>
                </div>
                <p className="text-xs text-[#A1A1AA]">
                  Atur frekuensi (`Harian` – `Tahunan`) dan hari pelaksanaan PM untuk setiap mesin.
                </p>
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!tplMesinKunci.trim() || !tplPertanyaan.trim()) return;
                  await saveTemplate.mutateAsync({
                    mesin_kunci: tplMesinKunci.trim().toUpperCase(),
                    pertanyaan: tplPertanyaan.trim(),
                    tipe: tplTipe,
                    satuan: tplSatuan.trim(),
                    urutan: templates.length + 1,
                    is_active: true,
                  });
                  setTplPertanyaan('');
                  setTplSatuan('');
                }}
                className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 space-y-3"
              >
                <h3 className="text-sm font-semibold text-[#F8FAFC]">
                  Tambah Item Checklist PM ({templates.length})
                </h3>
                <input
                  required
                  type="text"
                  value={tplMesinKunci}
                  onChange={(e) => setTplMesinKunci(e.target.value)}
                  placeholder="Mesin Kunci (contoh: M-001 atau CHILLER)"
                  className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                />
                <input
                  required
                  type="text"
                  value={tplPertanyaan}
                  onChange={(e) => setTplPertanyaan(e.target.value)}
                  placeholder="Pertanyaan pengecekan checksheet..."
                  className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                />
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={tplTipe}
                    onChange={(e) => setTplTipe(e.target.value as 'ok_ng' | 'angka' | 'teks')}
                    className="luxury-input px-3 py-2 rounded-xl text-xs"
                  >
                    <option value="ok_ng">OK / NG</option>
                    <option value="angka">Angka Ukur</option>
                    <option value="teks">Teks</option>
                  </select>
                  <input
                    type="text"
                    value={tplSatuan}
                    onChange={(e) => setTplSatuan(e.target.value)}
                    placeholder="Satuan (opsional)"
                    className="luxury-input px-3 py-2 rounded-xl text-xs"
                  />
                </div>
                <TactileButton type="submit" variant="gold" icon="plus" className="w-full py-2 text-xs">
                  Simpan Item Checklist
                </TactileButton>
              </form>
            </div>
          )}
        </div>
      </div>

      {/* Drawer Tambah Plan PM */}
      <SlideOverLayer
        open={planDrawerOpen}
        onClose={() => setPlanDrawerOpen(false)}
        title="Tambah Rencana Preventive Maintenance"
        icon="calendar-check"
        size="md"
        footer={
          <TactileButton
            variant="gold"
            disabled={savePlan.isPending}
            onClick={async () => {
              if (!planForm.mesin?.trim()) return;
              await savePlan.mutateAsync(planForm);
              setPlanDrawerOpen(false);
            }}
            icon="disk"
            iconVariant="sr"
            className="px-4 py-2 text-xs"
          >
            Simpan Plan PM
          </TactileButton>
        }
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">Lokasi</label>
            <select
              value={planForm.lokasi}
              onChange={(e) => setPlanForm((s) => ({ ...s, lokasi: e.target.value }))}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            >
              <option value="Mesin LBI 1">Mesin LBI 1</option>
              <option value="Mesin LBI 2">Mesin LBI 2</option>
              <option value="Fac & Utl LBI 1">Fac &amp; Utl LBI 1</option>
              <option value="Fac & Utl LBI 2">Fac &amp; Utl LBI 2</option>
            </select>
          </div>
          <div>
            <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">Mesin *</label>
            <input
              type="text"
              value={planForm.mesin || ''}
              onChange={(e) => setPlanForm((s) => ({ ...s, mesin: e.target.value }))}
              placeholder="Contoh: M-001 — Dumpling Machine 1"
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">Frekuensi</label>
              <select
                value={planForm.frekuensi}
                onChange={(e) => setPlanForm((s) => ({ ...s, frekuensi: e.target.value as PmFrequency }))}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              >
                {FREQUENCIES.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">Hari Pelaksanaan</label>
              <input
                type="text"
                value={planForm.hari_pelaksanaan || ''}
                onChange={(e) => setPlanForm((s) => ({ ...s, hari_pelaksanaan: e.target.value }))}
                placeholder="Senin / Tgl 15"
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              />
            </div>
          </div>
        </div>
      </SlideOverLayer>

      {/* Modal Cetak QR Jadwal Bulanan PM (A4) */}
      <PmScheduleQrPrintModal
        open={qrPrintOpen}
        onClose={() => setQrPrintOpen(false)}
        periodeLabel={formatMonthYearId(currentPeriod)}
        lokasiFilter={lokasiFilter}
        plans={filteredPlans}
      />
    </div>
  );
};
