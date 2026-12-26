import React, { useMemo, useState } from 'react';
import type { MasterAssetFull } from '../../hooks/useMasterDatabaseQueries';
import {
  stripLegacyFrequencyTag,
  useDeletePmPlan,
  useSavePmPlan,
  type PmChecklistTemplate,
  type PmFrequency,
  type PmPlanRecord,
} from '../../hooks/useMaintenanceQueries';
import {
  formatShortDateId,
  resolveEffectiveFrequency,
  type CanonicalPmFrequency,
} from '../../utils/pmScheduleEngine';
import {
  PM_FREQUENCY_LIST,
  PM_FREQUENCY_SORT_ORDER,
  getActiveCycleMonthsPreview,
  getNearestScheduleSummary,
  isMultiMonthFrequency,
  parseAnchorYearMonth,
  resolveSmartMulaiPlanOnFreqChange,
} from '../../constants/pmFrequencies';
import { useServerTime } from '../../hooks/useServerTime';
import { useShiftSessionStore } from '../../store/useShiftSessionStore';
import { filterChecklistTemplatesForSchedule } from '../../utils/pmChecklistMatching';
import { PmFrequencyBadge } from '../../components/maintenance/PmFrequencyBadge';
import { PmMultiMonthCyclePreview } from '../../components/maintenance/PmMultiMonthCyclePreview';
import { PmPlanDeleteConfirmModal } from '../../components/maintenance/PmPlanDeleteConfirmModal';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { SearchableSelect } from '../../components/ui/SearchableSelect';

const FULL_FREQUENCIES: readonly CanonicalPmFrequency[] = PM_FREQUENCY_LIST;
const FREQ_ORDER: Record<CanonicalPmFrequency, number> = PM_FREQUENCY_SORT_ORDER;

const HARI_OPTIONS = [
  'Bebas',
  'Hari Kerja',
  'Akhir Pekan',
  'Senin',
  'Selasa',
  'Rabu',
  'Kamis',
  'Jumat',
  'Sabtu',
  'Minggu',
];

interface PmAssetPlanEditorModalProps {
  open: boolean;
  asset: MasterAssetFull | null;
  allPlans: PmPlanRecord[];
  templates?: PmChecklistTemplate[];
  canManage: boolean;
  /** Tahun & bulan yang sedang aktif di layar Jadwal Bulanan (default bulan WIB berjalan) */
  activeYear?: number;
  activeMonth?: number;
  refDateIso?: string;
  onClose: () => void;
  onOpenCmmsCard: (assetId: string) => void;
  onOpenMasterChecklist?: (target: {
    assetId: string;
    machineName: string;
    lokasi: string;
    frekuensi: string;
  }) => void;
}

interface PlanDraftState {
  frekuensi: CanonicalPmFrequency;
  hariPelaksanaan: string;
  mulaiPlan: string;
  akhirPlan: string;
  catatan: string;
  wajibFoto: boolean;
  isActive: boolean;
}

function doesPlanMatchAsset(plan: PmPlanRecord, asset: MasterAssetFull): boolean {
  if (plan.asset_id) return plan.asset_id === asset.id;
  return (
    plan.lokasi.trim().toLowerCase() === asset.lokasi.trim().toLowerCase() &&
    plan.mesin.trim().toLowerCase() === asset.asset_name.trim().toLowerCase()
  );
}

function doDateWindowsOverlap(
  aStart?: string | null,
  aEnd?: string | null,
  bStart?: string | null,
  bEnd?: string | null
): boolean {
  const s1 = aStart?.trim() || '0000-01-01';
  const e1 = aEnd?.trim() || '9999-12-31';
  const s2 = bStart?.trim() || '0000-01-01';
  const e2 = bEnd?.trim() || '9999-12-31';
  return s1 <= e2 && s2 <= e1;
}

export const PmAssetPlanEditorModal: React.FC<PmAssetPlanEditorModalProps> = ({
  open,
  asset,
  allPlans,
  templates = [],
  canManage,
  activeYear,
  activeMonth,
  refDateIso,
  onClose,
  onOpenCmmsCard,
  onOpenMasterChecklist,
}) => {
  if (!open || !asset || !canManage) return null;

  return (
    <PmAssetPlanEditorModalInner
      key={asset.id}
      asset={asset}
      allPlans={allPlans}
      templates={templates}
      activeYear={activeYear}
      activeMonth={activeMonth}
      refDateIso={refDateIso}
      onClose={onClose}
      onOpenCmmsCard={onOpenCmmsCard}
      onOpenMasterChecklist={onOpenMasterChecklist}
    />
  );
};

interface PmAssetPlanEditorModalInnerProps {
  asset: MasterAssetFull;
  allPlans: PmPlanRecord[];
  templates: PmChecklistTemplate[];
  activeYear?: number;
  activeMonth?: number;
  refDateIso?: string;
  onClose: () => void;
  onOpenCmmsCard: (assetId: string) => void;
  onOpenMasterChecklist?: (target: {
    assetId: string;
    machineName: string;
    lokasi: string;
    frekuensi: string;
  }) => void;
}

const PmAssetPlanEditorModalInner: React.FC<PmAssetPlanEditorModalInnerProps> = ({
  asset,
  allPlans,
  templates,
  activeYear,
  activeMonth,
  refDateIso,
  onClose,
  onOpenCmmsCard,
  onOpenMasterChecklist,
}) => {
  const { wibDate } = useServerTime(60_000);
  const showRealtimeToast = useShiftSessionStore((s) => s.showRealtimeToast);
  const savePlanMutation = useSavePmPlan();
  const deletePlanMutation = useDeletePmPlan();

  const resolvedRefIso = refDateIso || wibDate || '2026-12-01';
  const parsedRef = parseAnchorYearMonth(resolvedRefIso) || { year: 2026, month: 12, day: 1 };
  const resolvedActiveYear = activeYear ?? parsedRef.year;
  const resolvedActiveMonth = activeMonth ?? parsedRef.month;
  const activeMonthFirstIso = `${resolvedActiveYear}-${String(resolvedActiveMonth).padStart(2, '0')}-01`;

  // State inline edit untuk plan aktif / nonaktif yang dipilih
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<PlanDraftState | null>(null);
  const [showInactive, setShowInactive] = useState(false);
  const [deleteTargetPlan, setDeleteTargetPlan] = useState<PmPlanRecord | null>(null);

  // State form tambah frekuensi baru
  const [editMulaiTouched, setEditMulaiTouched] = useState(false);
  const [newMulaiTouched, setNewMulaiTouched] = useState(false);
  const [newPlanFreq, setNewPlanFreq] = useState<CanonicalPmFrequency>('Bulanan');
  const [newPlanHari, setNewPlanHari] = useState<string>('Bebas');
  const [newPlanMulai, setNewPlanMulai] = useState<string>('');
  const [newPlanAkhir, setNewPlanAkhir] = useState<string>('');
  const [newPlanCatatan, setNewPlanCatatan] = useState<string>('');
  const [newPlanWajibFoto, setNewPlanWajibFoto] = useState<boolean>(
    () => asset.pm_wajib_foto !== false
  );

  const [feedback, setFeedback] = useState<{
    tone: 'success' | 'error';
    message: string;
  } | null>(null);

  const { activePlans, inactivePlans } = useMemo(() => {
    const matched = allPlans.filter((p) => doesPlanMatchAsset(p, asset));
    const sortFn = (a: PmPlanRecord, b: PmPlanRecord) => {
      const fa = resolveEffectiveFrequency(a.frekuensi, a.catatan);
      const fb = resolveEffectiveFrequency(b.frekuensi, b.catatan);
      return FREQ_ORDER[fa] - FREQ_ORDER[fb] || a.plan_code.localeCompare(b.plan_code, 'id');
    };
    return {
      activePlans: matched.filter((p) => p.is_active).sort(sortFn),
      inactivePlans: matched.filter((p) => !p.is_active).sort(sortFn),
    };
  }, [allPlans, asset]);

  // Helper hitung item checklist per frekuensi pada mesin ini
  const templateCountByFreq = useMemo(() => {
    const map = new Map<CanonicalPmFrequency, number>();
    for (const freq of FULL_FREQUENCIES) {
      const count = filterChecklistTemplatesForSchedule(templates, {
        assetId: asset.id,
        assetCode: asset.asset_code,
        machineName: asset.asset_name,
        lokasi: asset.lokasi,
        frekuensi: freq,
      }).length;
      map.set(freq, count);
    }
    return map;
  }, [asset, templates]);

  const isBusy = savePlanMutation.isPending || deletePlanMutation.isPending;

  const startEditingPlan = (p: PmPlanRecord) => {
    const effFreq = resolveEffectiveFrequency(p.frekuensi, p.catatan);
    setEditingPlanId(p.id);
    setEditMulaiTouched(false);
    setEditDraft({
      frekuensi: effFreq,
      hariPelaksanaan: p.hari_pelaksanaan?.trim() || 'Bebas',
      mulaiPlan: p.mulai_plan ? p.mulai_plan.slice(0, 10) : '',
      akhirPlan: p.akhir_plan ? p.akhir_plan.slice(0, 10) : '',
      catatan: stripLegacyFrequencyTag(p.catatan),
      wajibFoto: p.wajib_foto !== false,
      isActive: p.is_active !== false,
    });
    setFeedback(null);
  };

  const cancelEditing = () => {
    setEditingPlanId(null);
    setEditDraft(null);
    setEditMulaiTouched(false);
  };

  // Cek konflik duplikasi frekuensi aktif pada jendela tanggal bertumpuk
  const findOverlappingActiveConflict = (
    targetFreq: CanonicalPmFrequency,
    mulai: string,
    akhir: string,
    excludePlanId?: string
  ): PmPlanRecord | undefined => {
    return activePlans.find((other) => {
      if (excludePlanId && other.id === excludePlanId) return false;
      const otherFreq = resolveEffectiveFrequency(other.frekuensi, other.catatan);
      if (otherFreq !== targetFreq) return false;
      return doDateWindowsOverlap(mulai || null, akhir || null, other.mulai_plan, other.akhir_plan);
    });
  };

  const handleSaveEditedPlan = async (plan: PmPlanRecord) => {
    if (!editDraft) return;
    if (editDraft.mulaiPlan && editDraft.akhirPlan && editDraft.mulaiPlan > editDraft.akhirPlan) {
      setFeedback({
        tone: 'error',
        message: 'Tanggal Mulai Plan tidak boleh lebih besar dari Tanggal Akhir Plan.',
      });
      return;
    }

    if (editDraft.isActive) {
      const conflict = findOverlappingActiveConflict(
        editDraft.frekuensi,
        editDraft.mulaiPlan,
        editDraft.akhirPlan,
        plan.id
      );
      if (conflict) {
        setFeedback({
          tone: 'error',
          message: `Frekuensi ${editDraft.frekuensi} sudah aktif di ${conflict.plan_code} dengan rentang tanggal bertumpuk. Sesuaikan tanggal atau jeda salah satu plan.`,
        });
        return;
      }
    }

    const oldFreq = resolveEffectiveFrequency(plan.frekuensi, plan.catatan);
    // Pastikan plan frekuensi >= 2 Bulanan yang belum punya tanggal mulai otomatis memakai bulan aktif saat ini
    const finalMulaiPlan =
      editDraft.mulaiPlan ||
      (isMultiMonthFrequency(editDraft.frekuensi) ? activeMonthFirstIso : null);

    try {
      await savePlanMutation.mutateAsync({
        id: plan.id,
        asset_id: asset.id,
        lokasi: asset.lokasi,
        mesin: asset.asset_name,
        frekuensi: editDraft.frekuensi as PmFrequency,
        hari_pelaksanaan: editDraft.hariPelaksanaan || 'Bebas',
        mulai_plan: finalMulaiPlan,
        akhir_plan: editDraft.akhirPlan || null,
        catatan: stripLegacyFrequencyTag(editDraft.catatan),
        wajib_foto: editDraft.wajibFoto,
        is_active: editDraft.isActive,
      });
      setEditingPlanId(null);
      setEditDraft(null);
      setEditMulaiTouched(false);
      const nearestLabel = getNearestScheduleSummary({
        frekuensi: editDraft.frekuensi,
        mulaiPlanIso: finalMulaiPlan,
        refDateIso: activeMonthFirstIso,
      });
      const anchorMonthNum =
        parseAnchorYearMonth(finalMulaiPlan)?.month ?? resolvedActiveMonth;
      const cycleText = isMultiMonthFrequency(editDraft.frekuensi)
        ? ` · Aktif: ${getActiveCycleMonthsPreview(editDraft.frekuensi, anchorMonthNum).formatted}`
        : '';
      const successMsg =
        oldFreq !== editDraft.frekuensi
          ? `Plan ${plan.plan_code} diubah (${oldFreq} → ${editDraft.frekuensi}) · Jadwal terdekat: ${nearestLabel}${cycleText}`
          : `Plan ${plan.plan_code} (${editDraft.frekuensi}) diperbarui · Jadwal terdekat: ${nearestLabel}`;
      setFeedback({
        tone: 'success',
        message: successMsg,
      });
      showRealtimeToast(successMsg, 'success', 4200);
    } catch (err: unknown) {
      setFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Gagal menyimpan perubahan plan PM.',
      });
    }
  };

  const handleTogglePlanActive = async (plan: PmPlanRecord, nextActive: boolean) => {
    const effFreq = resolveEffectiveFrequency(plan.frekuensi, plan.catatan);
    if (nextActive) {
      const conflict = findOverlappingActiveConflict(
        effFreq,
        plan.mulai_plan || '',
        plan.akhir_plan || '',
        plan.id
      );
      if (conflict) {
        setFeedback({
          tone: 'error',
          message: `Tidak dapat mengaktifkan ${plan.plan_code} karena frekuensi ${effFreq} sudah aktif pada ${conflict.plan_code}.`,
        });
        return;
      }
    }
    try {
      await savePlanMutation.mutateAsync({
        id: plan.id,
        is_active: nextActive,
      });
      if (editingPlanId === plan.id) {
        cancelEditing();
      }
      setFeedback({
        tone: 'success',
        message: nextActive
          ? `Plan ${plan.plan_code} (${effFreq}) diaktifkan kembali.`
          : `Plan ${plan.plan_code} (${effFreq}) dijeda (dinonaktifkan sementara).`,
      });
    } catch (err: unknown) {
      setFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Gagal mengubah status plan PM.',
      });
    }
  };

  const handleDeletePlan = (plan: PmPlanRecord) => {
    setDeleteTargetPlan(plan);
  };

  const handleConfirmDeletePlan = async () => {
    if (!deleteTargetPlan) return;
    const plan = deleteTargetPlan;
    const effFreq = resolveEffectiveFrequency(plan.frekuensi, plan.catatan);
    try {
      const res = await deletePlanMutation.mutateAsync(plan.id);
      if (editingPlanId === plan.id) {
        cancelEditing();
      }
      setDeleteTargetPlan(null);
      const preservedInfo =
        res.preserved_history_count > 0
          ? ` Data History PM (${res.preserved_history_count} riwayat) tetap aman.`
          : ' Data History PM yang sudah ada tetap aman.';
      const msg = `Plan ${plan.plan_code} (${effFreq}) dihapus dari jadwal aktif.${preservedInfo}`;
      setFeedback({
        tone: 'success',
        message: msg,
      });
      showRealtimeToast(msg, 'success', 4200);
    } catch (err: unknown) {
      setFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Gagal menghapus plan PM.',
      });
    }
  };

  const addConflict = findOverlappingActiveConflict(newPlanFreq, newPlanMulai, newPlanAkhir);
  const addDateInvalid = Boolean(newPlanMulai && newPlanAkhir && newPlanMulai > newPlanAkhir);
  const newFreqTplCount = templateCountByFreq.get(newPlanFreq) ?? 0;

  const handleAddPlanForAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (addDateInvalid || addConflict) return;
    const finalMulaiPlan =
      newPlanMulai || (isMultiMonthFrequency(newPlanFreq) ? activeMonthFirstIso : null);
    try {
      const created = await savePlanMutation.mutateAsync({
        asset_id: asset.id,
        lokasi: asset.lokasi,
        mesin: asset.asset_name,
        frekuensi: newPlanFreq as PmFrequency,
        hari_pelaksanaan: newPlanHari || 'Bebas',
        mulai_plan: finalMulaiPlan,
        akhir_plan: newPlanAkhir || null,
        catatan: stripLegacyFrequencyTag(newPlanCatatan),
        wajib_foto: newPlanWajibFoto,
        is_active: true,
      });
      const nearestLabel = getNearestScheduleSummary({
        frekuensi: newPlanFreq,
        mulaiPlanIso: finalMulaiPlan,
        refDateIso: activeMonthFirstIso,
      });
      setNewPlanCatatan('');
      setNewPlanMulai('');
      setNewPlanAkhir('');
      setNewMulaiTouched(false);
      const msg = `Plan baru ${created?.plan_code || ''} (${newPlanFreq}) ditambahkan · Jadwal terdekat: ${nearestLabel}`;
      setFeedback({
        tone: 'success',
        message: msg,
      });
      showRealtimeToast(msg, 'success', 4000);
    } catch (err: unknown) {
      setFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Gagal menambah plan PM.',
      });
    }
  };

  const renderPlanCard = (p: PmPlanRecord) => {
    const effFreq = resolveEffectiveFrequency(p.frekuensi, p.catatan);
    const cleanedNotes = stripLegacyFrequencyTag(p.catatan);
    const isEditing = editingPlanId === p.id && editDraft !== null;
    const tplCount = templateCountByFreq.get(effFreq) ?? 0;

    if (isEditing && editDraft) {
      const editChangedFreq = editDraft.frekuensi !== effFreq;
      const editDateInvalid = Boolean(
        editDraft.mulaiPlan && editDraft.akhirPlan && editDraft.mulaiPlan > editDraft.akhirPlan
      );
      const editConflict = editDraft.isActive
        ? findOverlappingActiveConflict(
            editDraft.frekuensi,
            editDraft.mulaiPlan,
            editDraft.akhirPlan,
            p.id
          )
        : undefined;
      const editTargetTplCount = templateCountByFreq.get(editDraft.frekuensi) ?? 0;
      const customHariNotInPreset =
        editDraft.hariPelaksanaan && !HARI_OPTIONS.includes(editDraft.hariPelaksanaan);

      return (
        <div
          key={p.id}
          className="bg-white dark:bg-[#0b1220] rounded-xl border border-amber-500/70 dark:border-[#f59e0b]/55 p-3.5 space-y-3 shadow-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-700/60">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/50 dark:border-[#f59e0b]/40 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                <FlaticonIcon name="edit" size="xs" />
                Edit Plan
              </span>
              <span className="font-mono text-[11px] font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                {p.plan_code}
              </span>
              {editChangedFreq && (
                <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                  {effFreq} → {editDraft.frekuensi}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={cancelEditing}
              disabled={isBusy}
              className="text-[11px] text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] cursor-pointer"
            >
              Tutup Editor
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-medium text-[#475569] dark:text-slate-400 mb-1">
                Frekuensi
              </label>
              <SearchableSelect
                value={editDraft.frekuensi}
                onChange={(val) => {
                  const nextFreq = val as CanonicalPmFrequency;
                  setEditDraft((prev) => {
                    if (!prev) return prev;
                    const smartAnchor = resolveSmartMulaiPlanOnFreqChange({
                      nextFreq,
                      currentMulaiPlan: prev.mulaiPlan,
                      activeYear: resolvedActiveYear,
                      activeMonth: resolvedActiveMonth,
                      isUserCustomAnchor: editMulaiTouched,
                    });
                    return { ...prev, frekuensi: nextFreq, mulaiPlan: smartAnchor };
                  });
                }}
                className="luxury-input w-full px-2.5 py-2 rounded-xl text-xs"
              >
                {FULL_FREQUENCIES.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </SearchableSelect>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#475569] dark:text-slate-400 mb-1">
                Aturan Hari Pelaksanaan
              </label>
              <SearchableSelect
                value={editDraft.hariPelaksanaan}
                onChange={(val) =>
                  setEditDraft((prev) =>
                    prev ? { ...prev, hariPelaksanaan: val } : prev
                  )
                }
                className="luxury-input w-full px-2.5 py-2 rounded-xl text-xs"
              >
                {customHariNotInPreset && (
                  <option value={editDraft.hariPelaksanaan}>{editDraft.hariPelaksanaan}</option>
                )}
                {HARI_OPTIONS.map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </SearchableSelect>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-medium text-[#475569] dark:text-slate-400">
                  {isMultiMonthFrequency(editDraft.frekuensi)
                    ? 'Bulan Mulai / Tanggal Acuan'
                    : 'Mulai Plan (Opsional)'}
                </label>
                {editDraft.mulaiPlan && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditMulaiTouched(false);
                      setEditDraft((prev) => (prev ? { ...prev, mulaiPlan: '' } : prev));
                    }}
                    className="text-[10px] text-slate-500 hover:text-rose-600 dark:hover:text-rose-300 cursor-pointer"
                  >
                    Kosongkan
                  </button>
                )}
              </div>
              <input
                type="date"
                value={editDraft.mulaiPlan}
                onChange={(e) => {
                  setEditMulaiTouched(Boolean(e.target.value));
                  setEditDraft((prev) => (prev ? { ...prev, mulaiPlan: e.target.value } : prev));
                }}
                className="luxury-input w-full px-2.5 py-2 rounded-xl text-xs"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-medium text-[#475569] dark:text-slate-400">
                  Akhir Plan (Opsional)
                </label>
                {editDraft.akhirPlan && (
                  <button
                    type="button"
                    onClick={() =>
                      setEditDraft((prev) => (prev ? { ...prev, akhirPlan: '' } : prev))
                    }
                    className="text-[10px] text-slate-500 hover:text-rose-600 dark:hover:text-rose-300 cursor-pointer"
                  >
                    Kosongkan
                  </button>
                )}
              </div>
              <input
                type="date"
                value={editDraft.akhirPlan}
                onChange={(e) =>
                  setEditDraft((prev) => (prev ? { ...prev, akhirPlan: e.target.value } : prev))
                }
                className="luxury-input w-full px-2.5 py-2 rounded-xl text-xs"
              />
            </div>
          </div>

          <PmMultiMonthCyclePreview
            frekuensi={editDraft.frekuensi}
            mulaiPlanIso={editDraft.mulaiPlan || null}
            activeYear={resolvedActiveYear}
            activeMonth={resolvedActiveMonth}
            onChangeMulaiPlan={(nextIso) => {
              setEditMulaiTouched(true);
              setEditDraft((prev) => (prev ? { ...prev, mulaiPlan: nextIso } : prev));
            }}
          />

          <div>
            <label className="block text-[11px] font-medium text-[#475569] dark:text-slate-400 mb-1">
              Catatan (Opsional)
            </label>
            <input
              type="text"
              value={editDraft.catatan}
              onChange={(e) =>
                setEditDraft((prev) => (prev ? { ...prev, catatan: e.target.value } : prev))
              }
              placeholder="Catatan tambahan program PM..."
              className="luxury-input w-full px-2.5 py-2 rounded-xl text-xs"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label className="bg-slate-100 dark:bg-[#1e293b] rounded-xl border border-slate-200 dark:border-slate-700/60 px-3 py-2 flex items-center justify-between gap-2 cursor-pointer">
              <span className="text-[11px] font-medium text-[#0f172a] dark:text-[#f8fafc]">
                Wajib Foto Teknisi
              </span>
              <input
                type="checkbox"
                checked={editDraft.wajibFoto}
                onChange={(e) =>
                  setEditDraft((prev) =>
                    prev ? { ...prev, wajibFoto: e.target.checked } : prev
                  )
                }
                className="w-4 h-4 accent-amber-600 dark:accent-[#f59e0b] cursor-pointer"
              />
            </label>

            <label className="bg-slate-100 dark:bg-[#1e293b] rounded-xl border border-slate-200 dark:border-slate-700/60 px-3 py-2 flex items-center justify-between gap-2 cursor-pointer">
              <span className="text-[11px] font-medium text-[#0f172a] dark:text-[#f8fafc]">
                Status Plan Aktif
              </span>
              <input
                type="checkbox"
                checked={editDraft.isActive}
                onChange={(e) =>
                  setEditDraft((prev) =>
                    prev ? { ...prev, isActive: e.target.checked } : prev
                  )
                }
                className="w-4 h-4 accent-emerald-600 dark:accent-emerald-500 cursor-pointer"
              />
            </label>
          </div>

          {/* Kesiapan Template Checklist & Validasi */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] px-2.5 py-2 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60">
            <span
              className={
                editTargetTplCount > 0
                  ? 'text-emerald-700 dark:text-emerald-300 font-medium inline-flex items-center gap-1.5'
                  : 'text-amber-700 dark:text-amber-300 font-medium inline-flex items-center gap-1.5'
              }
            >
              <FlaticonIcon
                name={editTargetTplCount > 0 ? 'check-circle' : 'triangle-warning'}
                variant="sr"
                size="xs"
              />
              {editTargetTplCount > 0
                ? `Checklist ${editDraft.frekuensi}: ${editTargetTplCount} item siap`
                : `Belum ada item checklist khusus ${editDraft.frekuensi}`}
            </span>
            {onOpenMasterChecklist && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenMasterChecklist({
                    assetId: asset.id,
                    machineName: asset.asset_name,
                    lokasi: asset.lokasi,
                    frekuensi: editDraft.frekuensi,
                  });
                }}
                className="text-[11px] font-semibold text-sky-700 dark:text-[#38bdf8] hover:underline cursor-pointer"
              >
                Atur Item Checklist →
              </button>
            )}
          </div>

          {editDateInvalid && (
            <p className="text-[11px] text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/15 border border-rose-500/30 rounded-lg px-2.5 py-1.5">
              Tanggal Mulai Plan tidak boleh lebih besar dari Tanggal Akhir Plan.
            </p>
          )}

          {editConflict && (
            <p className="text-[11px] text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/15 border border-rose-500/30 rounded-lg px-2.5 py-1.5">
              Frekuensi {editDraft.frekuensi} sudah aktif pada {editConflict.plan_code} di periode tanggal yang bertumpuk.
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <TactileButton
              type="button"
              variant="secondary"
              onClick={cancelEditing}
              disabled={isBusy}
              className="px-3 py-1.5 text-xs"
            >
              Batal
            </TactileButton>
            <TactileButton
              type="button"
              variant="gold"
              onClick={() => handleSaveEditedPlan(p)}
              disabled={isBusy || editDateInvalid || Boolean(editConflict)}
              icon="disk"
              iconVariant="sr"
              className="px-3.5 py-1.5 text-xs"
            >
              {savePlanMutation.isPending ? 'Menyimpan...' : 'Simpan Perubahan'}
            </TactileButton>
          </div>
        </div>
      );
    }

    return (
      <div
        key={p.id}
        className={`rounded-xl border p-3 flex items-start justify-between gap-2.5 transition-colors ${
          p.is_active
            ? 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60'
            : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200/80 dark:border-slate-700/40 opacity-85'
        }`}
      >
        <div className="space-y-1 min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <PmFrequencyBadge frekuensi={effFreq} showShortCode />
            <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 text-slate-600 dark:text-slate-300">
              {p.plan_code}
            </span>
            {!p.is_active && (
              <StatusBadge tone="neutral" icon={false} label="Dijeda" />
            )}
            <span
              className={`text-[10px] px-1.5 py-0.5 rounded border ${
                p.wajib_foto !== false
                  ? 'bg-sky-50 dark:bg-sky-500/10 border-sky-300/60 dark:border-sky-500/30 text-sky-700 dark:text-sky-300'
                  : 'bg-slate-200/60 dark:bg-white/[0.06] border-slate-300 dark:border-slate-700/60 text-slate-600 dark:text-slate-400'
              }`}
              title={
                p.wajib_foto !== false
                  ? 'Teknisi wajib unggah foto item PM'
                  : 'Unggah foto item PM bersifat opsional'
              }
            >
              {p.wajib_foto !== false ? 'Wajib Foto' : 'Foto Opsional'}
            </span>
            <span
              className={`text-[10px] px-1.5 py-0.5 rounded border ${
                tplCount > 0
                  ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-300/60 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                  : 'bg-amber-50 dark:bg-amber-500/10 border-amber-300/60 dark:border-amber-500/30 text-amber-700 dark:text-amber-300'
              }`}
              title={
                tplCount > 0
                  ? `${tplCount} item checklist aktif tersedia untuk frekuensi ${effFreq}`
                  : `Belum ada item checklist terdaftar untuk frekuensi ${effFreq}`
              }
            >
              {tplCount > 0 ? `${tplCount} item cek` : 'Checklist kosong'}
            </span>
          </div>

          <p className="text-[11px] text-[#475569] dark:text-slate-400">
            Hari: <span className="text-[#0f172a] dark:text-slate-200 font-medium">{p.hari_pelaksanaan || 'Bebas'}</span> ·{' '}
            {p.mulai_plan ? formatShortDateId(p.mulai_plan) : 'Sejak awal'} –{' '}
            {p.akhir_plan ? formatShortDateId(p.akhir_plan) : 'Berjalan'}
          </p>

          {cleanedNotes && (
            <p className="text-[11px] text-slate-700 dark:text-slate-300">{cleanedNotes}</p>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => startEditingPlan(p)}
            disabled={isBusy}
            title="Edit frekuensi & aturan plan ini"
            className="p-1.5 rounded-lg bg-white dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 text-amber-700 dark:text-amber-300 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 cursor-pointer"
          >
            <FlaticonIcon name="edit" size="xs" />
          </button>

          <button
            type="button"
            onClick={() => handleTogglePlanActive(p, !p.is_active)}
            disabled={isBusy}
            aria-label={
              p.is_active
                ? `Nonaktifkan / jeda sementara plan ${p.plan_code}`
                : `Aktifkan kembali plan ${p.plan_code}`
            }
            title={
              p.is_active
                ? 'Nonaktifkan / Jeda sementara — sembunyikan dari jadwal bulanan, bisa diaktifkan kembali kapan saja'
                : 'Aktifkan kembali program plan PM ini ke jadwal aktif'
            }
            className={`p-1.5 rounded-lg border cursor-pointer ${
              p.is_active
                ? 'bg-white dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-slate-600 dark:text-slate-300 hover:border-amber-500/60'
                : 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25'
            }`}
          >
            <FlaticonIcon name={p.is_active ? 'eye-crossed' : 'eye'} size="xs" />
          </button>

          <button
            type="button"
            onClick={() => handleDeletePlan(p)}
            disabled={isBusy}
            aria-label={`Hapus program plan ${p.plan_code} dari jadwal aktif`}
            title="Hapus dari daftar plan aktif (permanen — data History PM yang sudah pernah dikerjakan tetap aman)"
            className="p-1.5 rounded-lg bg-rose-50 dark:bg-rose-500/15 border border-rose-500/25 text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 cursor-pointer"
          >
            <FlaticonIcon name="trash" size="xs" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <>
      <DraggableModal
      open={true}
      onClose={onClose}
      title={`Edit Plan PM · ${asset.asset_name}`}
      icon="calendar-check"
      badge={<StatusBadge tone="gold" icon={false} label={asset.asset_code} />}
      size="lg"
      isDirty={Boolean(editingPlanId)}
      dirtyConfirmText="Perubahan pada program Plan PM sedang diedit dan belum disimpan. Tutup modal ini?"
      footerLeft={
        <TactileButton
          variant="secondary"
          onClick={() => {
            const id = asset.id;
            onClose();
            onOpenCmmsCard(id);
          }}
          icon="microchip"
          className="px-3 py-1.5 text-xs"
        >
          Buka Kartu Mesin CMMS
        </TactileButton>
      }
      footer={
        <TactileButton
          variant="obsidian"
          onClick={onClose}
          className="px-3.5 py-1.5 text-xs"
        >
          Selesai
        </TactileButton>
      }
    >
      <div className="space-y-4 text-xs">
        {/* Ringkasan Lokasi & Status Foto Global Mesin */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60">
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#475569] dark:text-slate-300">
            <span className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">{asset.lokasi}</span>
            <span className="text-slate-400">·</span>
            <span>{activePlans.length} program aktif</span>
            {inactivePlans.length > 0 && (
              <>
                <span className="text-slate-400">·</span>
                <span className="text-slate-500 dark:text-slate-400">
                  {inactivePlans.length} dijeda
                </span>
              </>
            )}
          </div>
          {asset.pm_wajib_foto === false && (
            <StatusBadge tone="neutral" icon={false} label="Global Mesin: Foto Opsional" />
          )}
        </div>

        {/* Feedback Banner */}
        {feedback && (
          <div
            className={`rounded-xl border px-3 py-2.5 flex items-center justify-between gap-2 text-xs ${
              feedback.tone === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/35 text-emerald-800 dark:text-emerald-200'
                : 'bg-rose-50 dark:bg-rose-500/15 border-rose-500/35 text-rose-800 dark:text-rose-200'
            }`}
          >
            <span className="flex items-center gap-2">
              <FlaticonIcon
                name={feedback.tone === 'success' ? 'check-circle' : 'triangle-warning'}
                variant="sr"
                size="sm"
              />
              {feedback.message}
            </span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-current opacity-70 hover:opacity-100 cursor-pointer"
            >
              <FlaticonIcon name="cross-small" size="xs" />
            </button>
          </div>
        )}

        {/* Daftar Plan Aktif Mesin Ini */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
              Program Plan PM Aktif ({activePlans.length})
            </h4>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Mata = Jeda sementara · Sampah = Hapus dari jadwal aktif (History PM tetap aman)
            </span>
          </div>

          {activePlans.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-[#1e293b] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3">
              Belum ada program PM aktif untuk mesin ini. Tambahkan plan di bawah atau aktifkan plan yang dijeda.
            </p>
          ) : (
            <div className="space-y-2">{activePlans.map((p) => renderPlanCard(p))}</div>
          )}
        </div>

        {/* Program Dijeda / Nonaktif (Opsional jika ada) */}
        {inactivePlans.length > 0 && (
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => setShowInactive((v) => !v)}
              className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] cursor-pointer"
            >
              <FlaticonIcon
                name={showInactive ? 'angle-small-down' : 'angle-small-right'}
                size="xs"
              />
              <span>Program Dijeda / Nonaktif ({inactivePlans.length})</span>
            </button>
            {showInactive && (
              <div className="space-y-2">{inactivePlans.map((p) => renderPlanCard(p))}</div>
            )}
          </div>
        )}

        {/* Form Tambah Plan PM Baru untuk Mesin Ini */}
        <form
          onSubmit={handleAddPlanForAsset}
          className="bg-slate-100 dark:bg-[#1e293b] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3.5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
              + Tambah Frekuensi Plan PM
            </h4>
            <span
              className={`text-[11px] ${
                newFreqTplCount > 0
                  ? 'text-emerald-700 dark:text-emerald-300'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {newFreqTplCount > 0
                ? `${newFreqTplCount} item checklist ${newPlanFreq} tersedia`
                : `Checklist ${newPlanFreq}: 0 item`}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] text-[#475569] dark:text-slate-400 mb-1">
                Frekuensi
              </label>
              <SearchableSelect
                value={newPlanFreq}
                onChange={(val) => {
                  const nextFreq = val as CanonicalPmFrequency;
                  setNewPlanFreq(nextFreq);
                  setNewPlanMulai((prev) =>
                    resolveSmartMulaiPlanOnFreqChange({
                      nextFreq,
                      currentMulaiPlan: prev,
                      activeYear: resolvedActiveYear,
                      activeMonth: resolvedActiveMonth,
                      isUserCustomAnchor: newMulaiTouched,
                    })
                  );
                }}
                className="luxury-input w-full px-2.5 py-2 rounded-xl text-xs"
              >
                {FULL_FREQUENCIES.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </SearchableSelect>
            </div>
            <div>
              <label className="block text-[11px] text-[#475569] dark:text-slate-400 mb-1">
                Aturan Hari Pelaksanaan
              </label>
              <SearchableSelect
                value={newPlanHari}
                onChange={(val) => setNewPlanHari(val)}
                className="luxury-input w-full px-2.5 py-2 rounded-xl text-xs"
              >
                {HARI_OPTIONS.map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </SearchableSelect>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] text-[#475569] dark:text-slate-400 mb-1">
                {isMultiMonthFrequency(newPlanFreq)
                  ? 'Bulan Mulai / Tanggal Acuan'
                  : 'Mulai Plan (Opsional)'}
              </label>
              <input
                type="date"
                value={newPlanMulai}
                onChange={(e) => {
                  setNewMulaiTouched(Boolean(e.target.value));
                  setNewPlanMulai(e.target.value);
                }}
                className="luxury-input w-full px-2.5 py-2 rounded-xl text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#475569] dark:text-slate-400 mb-1">
                Akhir Plan (Opsional)
              </label>
              <input
                type="date"
                value={newPlanAkhir}
                onChange={(e) => setNewPlanAkhir(e.target.value)}
                className="luxury-input w-full px-2.5 py-2 rounded-xl text-xs"
              />
            </div>
          </div>

          <PmMultiMonthCyclePreview
            frekuensi={newPlanFreq}
            mulaiPlanIso={newPlanMulai || null}
            activeYear={resolvedActiveYear}
            activeMonth={resolvedActiveMonth}
            onChangeMulaiPlan={(nextIso) => {
              setNewMulaiTouched(true);
              setNewPlanMulai(nextIso);
            }}
          />

          <div>
            <label className="block text-[11px] text-[#475569] dark:text-slate-400 mb-1">
              Catatan (Opsional)
            </label>
            <input
              type="text"
              value={newPlanCatatan}
              onChange={(e) => setNewPlanCatatan(e.target.value)}
              placeholder="Catatan tambahan program PM..."
              className="luxury-input w-full px-2.5 py-2 rounded-xl text-xs"
            />
          </div>

          <label className="bg-white dark:bg-[#0b1220] rounded-xl border border-slate-200 dark:border-slate-700/60 px-3 py-2 flex items-center justify-between gap-2 cursor-pointer">
            <span className="text-[11px] font-medium text-[#0f172a] dark:text-[#f8fafc]">
              Wajib Upload Foto untuk Teknisi (Jadwal Ini)
            </span>
            <input
              type="checkbox"
              checked={newPlanWajibFoto}
              onChange={(e) => setNewPlanWajibFoto(e.target.checked)}
              className="w-4 h-4 accent-amber-600 dark:accent-[#f59e0b] cursor-pointer"
            />
          </label>

          {addDateInvalid && (
            <p className="text-[11px] text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/15 border border-rose-500/30 rounded-lg px-2.5 py-1.5">
              Tanggal Mulai Plan tidak boleh lebih besar dari Tanggal Akhir Plan.
            </p>
          )}

          {addConflict && (
            <div className="text-[11px] text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-500/15 border border-amber-400/50 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2">
              <span>
                Frekuensi <strong>{newPlanFreq}</strong> sudah aktif pada{' '}
                <span className="font-mono font-semibold">{addConflict.plan_code}</span>.
              </span>
              <button
                type="button"
                onClick={() => startEditingPlan(addConflict)}
                className="px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white font-semibold text-[11px] cursor-pointer"
              >
                Edit {addConflict.plan_code}
              </button>
            </div>
          )}

          <TactileButton
            type="submit"
            variant="gold"
            disabled={isBusy || addDateInvalid || Boolean(addConflict)}
            icon="plus"
            className="w-full py-2 text-xs"
          >
            {savePlanMutation.isPending ? 'Menyimpan...' : 'Tambahkan Plan PM'}
          </TactileButton>
        </form>
      </div>
    </DraggableModal>

      <PmPlanDeleteConfirmModal
        open={Boolean(deleteTargetPlan)}
        plan={
          deleteTargetPlan
            ? {
                id: deleteTargetPlan.id,
                plan_code: deleteTargetPlan.plan_code,
                mesin: asset.asset_name,
                lokasi: asset.lokasi,
                frekuensi: deleteTargetPlan.frekuensi,
                catatan: deleteTargetPlan.catatan,
                is_active: deleteTargetPlan.is_active,
              }
            : null
        }
        isDeleting={deletePlanMutation.isPending}
        isPausing={savePlanMutation.isPending}
        onClose={() => setDeleteTargetPlan(null)}
        onConfirmDelete={handleConfirmDeletePlan}
        onPauseInstead={
          deleteTargetPlan?.is_active
            ? async () => {
                const target = deleteTargetPlan;
                await handleTogglePlanActive(target, false);
                setDeleteTargetPlan(null);
              }
            : null
        }
      />
    </>
  );
};
