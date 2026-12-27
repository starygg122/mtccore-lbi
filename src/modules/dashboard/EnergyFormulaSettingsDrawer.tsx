import React, { useMemo, useState } from 'react';
import {
  useSaveEnergyCtFactors,
  useSaveEnergyFormulas,
  useSaveEnergyTariffs,
  type MonitoringSnapshotRow,
} from '../../hooks/useMonitoringQueries';
import { isAdminOrSuper } from '../../lib/rbac';
import { useTabStore } from '../../stores/useTabStore';
import {
  buildFormulaReadableString,
  computeBuildingReactiveMetrics,
  COST_INFO_TOOLTIP,
  DEFAULT_ENERGY_FORMULAS,
  DEFAULT_ENERGY_TARIFFS,
  DEFAULT_KVARH_SAFE_LIMIT_FACTOR,
  evaluateAllFormulas,
  evaluateFormulaBandSplit,
  formatRupiah,
  getCtFactor,
  getElectricityTariffBadge,
  isElectricityMeterCode,
  type EnergyCtFactors,
  type EnergyFormulaDef,
  type EnergyTariffConfig,
  type EnergyUtilityGroup,
  type FormulaOp,
  type FormulaSourceType,
} from '../../utils/energyFormulaEngine';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';

export type EnergySettingsTab = 'tariffs' | 'ct_factors' | 'formulas';

interface EnergyFormulaSettingsDrawerProps {
  open: boolean;
  initialTab: EnergySettingsTab;
  onClose: () => void;
  tariffs: EnergyTariffConfig;
  formulas: EnergyFormulaDef[];
  ctFactors: EnergyCtFactors;
  ctFactorsConfigured?: boolean;
  energyItems: MonitoringSnapshotRow[];
  sampleValuesByCode: Record<string, number>;
}

const UTILITY_TABS: Array<{ id: EnergyUtilityGroup; label: string; unit: 'm³' | 'kWh' | 'kVArh' }> = [
  { id: 'water', label: 'Air (m³)', unit: 'm³' },
  { id: 'gas', label: 'Gas (m³)', unit: 'm³' },
  { id: 'electricity_kwh', label: 'Listrik Aktif (kWh)', unit: 'kWh' },
  { id: 'electricity_kvarh', label: 'Listrik Reaktif (kVArh)', unit: 'kVArh' },
];

const OPS: Array<{ value: FormulaOp; label: string }> = [
  { value: '+', label: '+ Tambah' },
  { value: '-', label: '− Kurang' },
  { value: '*', label: '× Kali' },
  { value: '/', label: '÷ Bagi' },
];

export const EnergyFormulaSettingsDrawer: React.FC<EnergyFormulaSettingsDrawerProps> = ({
  open,
  initialTab,
  onClose,
  tariffs,
  formulas,
  ctFactors,
  ctFactorsConfigured = true,
  energyItems,
  sampleValuesByCode,
}) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const canEditGlobal = isAdminOrSuper(currentUser?.role);

  const saveTariffsMut = useSaveEnergyTariffs();
  const saveFormulasMut = useSaveEnergyFormulas();
  const saveCtMut = useSaveEnergyCtFactors();

  const [tabOverride, setTabOverride] = useState<EnergySettingsTab | null>(null);
  const activeTab = tabOverride ?? initialTab;

  const [tariffDraft, setTariffDraft] = useState<{
    water: string;
    gas: string;
    bpKwh: string;
    lbpKwh: string;
    kvarh: string;
    safeLimitFactor: string;
  } | null>(null);

  const effectiveTariffInputs = tariffDraft ?? {
    water: tariffs.waterPerM3 !== null ? String(tariffs.waterPerM3) : '',
    gas: tariffs.gasPerM3 !== null ? String(tariffs.gasPerM3) : '',
    bpKwh: tariffs.electricityBpPerKwh !== null ? String(tariffs.electricityBpPerKwh) : '',
    lbpKwh: tariffs.electricityLbpPerKwh !== null ? String(tariffs.electricityLbpPerKwh) : '',
    kvarh: tariffs.electricityPerKvarh !== null ? String(tariffs.electricityPerKvarh) : '',
    safeLimitFactor: String(
      Number.isFinite(tariffs.kvarhSafeLimitFactor)
        ? tariffs.kvarhSafeLimitFactor
        : DEFAULT_KVARH_SAFE_LIMIT_FACTOR
    ),
  };

  const [ctDraft, setCtDraft] = useState<Record<string, string> | null>(null);
  const [ctSearch, setCtSearch] = useState('');

  const [formulaDraft, setFormulaDraft] = useState<EnergyFormulaDef[] | null>(null);
  const workingFormulas = formulaDraft ?? formulas;

  const [utilityFilter, setUtilityFilter] = useState<EnergyUtilityGroup>('electricity_kwh');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Faktor CT HANYA berlaku untuk meter Listrik (TIDAK pernah untuk Air maupun Gas)
  const electricityMeters = useMemo(
    () => energyItems.filter((it) => isElectricityMeterCode(it.code)),
    [energyItems]
  );

  const filteredCtMeters = useMemo(() => {
    const q = ctSearch.trim().toLowerCase();
    if (!q) return electricityMeters;
    return electricityMeters.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.code.toLowerCase().includes(q) ||
        m.group_name.toLowerCase().includes(q)
    );
  }, [electricityMeters, ctSearch]);

  const itemNameByCode = useMemo(() => {
    const map = new Map<string, string>();
    for (const it of energyItems) {
      map.set(it.code, `${it.name} (${it.code})`);
    }
    return map;
  }, [energyItems]);

  const formulaNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of workingFormulas) {
      map.set(f.id, f.name);
    }
    return map;
  }, [workingFormulas]);

  const livePreviewValues = useMemo(
    () => evaluateAllFormulas(workingFormulas, sampleValuesByCode),
    [workingFormulas, sampleValuesByCode]
  );

  const liveElecSplit = useMemo(
    () => evaluateFormulaBandSplit(workingFormulas, 'elec_total_kwh', sampleValuesByCode),
    [workingFormulas, sampleValuesByCode]
  );

  const liveDraftSafeFactor = useMemo(() => {
    const clean = effectiveTariffInputs.safeLimitFactor.trim().replace(',', '.');
    const n = Number(clean);
    return clean !== '' && Number.isFinite(n) && n >= 0 && n <= 5
      ? n
      : DEFAULT_KVARH_SAFE_LIMIT_FACTOR;
  }, [effectiveTariffInputs.safeLimitFactor]);

  const liveReactivePreview = useMemo(() => {
    const cleanTariff = effectiveTariffInputs.kvarh.trim().replace(',', '.');
    const parsedTariff = Number(cleanTariff);
    const kvarhTariff =
      cleanTariff !== '' && Number.isFinite(parsedTariff) && parsedTariff > 0 ? parsedTariff : null;
    const lbi1 = computeBuildingReactiveMetrics({
      totalKwh: livePreviewValues.elec_lbi1_kwh ?? 0,
      kvarhUsed: livePreviewValues.elec_lbi1_kvarh ?? 0,
      safeLimitFactor: liveDraftSafeFactor,
      kvarhTariff,
    });
    const lbi2 = computeBuildingReactiveMetrics({
      totalKwh: livePreviewValues.elec_lbi2_kwh ?? 0,
      kvarhUsed: livePreviewValues.elec_lbi2_kvarh ?? 0,
      safeLimitFactor: liveDraftSafeFactor,
      kvarhTariff,
    });
    const totalExcess = lbi1.excessKvarh + lbi2.excessKvarh;
    const totalCost =
      kvarhTariff !== null ? (lbi1.excessCost ?? 0) + (lbi2.excessCost ?? 0) : null;
    return { lbi1, lbi2, totalExcess, totalCost, kvarhTariff };
  }, [livePreviewValues, liveDraftSafeFactor, effectiveTariffInputs.kvarh]);

  const visibleFormulas = useMemo(
    () => workingFormulas.filter((f) => f.utility === utilityFilter),
    [workingFormulas, utilityFilter]
  );

  const mutateFormulas = (updater: (list: EnergyFormulaDef[]) => EnergyFormulaDef[]) => {
    setFeedback(null);
    setErrorMsg(null);
    setFormulaDraft((prev) => {
      const base = (prev ?? formulas).map((f) => ({
        ...f,
        terms: f.terms.map((t) => ({ ...t })),
      }));
      return updater(base);
    });
  };

  const handleClose = () => {
    setTabOverride(null);
    setTariffDraft(null);
    setCtDraft(null);
    setFormulaDraft(null);
    setFeedback(null);
    setErrorMsg(null);
    onClose();
  };

  const handleSaveTariffs = async () => {
    setFeedback(null);
    setErrorMsg(null);
    const parseInput = (val: string): number | null => {
      const clean = val.trim().replace(',', '.');
      if (!clean) return null;
      const n = Number(clean);
      return Number.isFinite(n) && n > 0 ? n : null;
    };

    const parseSafeFactor = (val: string): number => {
      const clean = val.trim().replace(',', '.');
      if (!clean) return DEFAULT_KVARH_SAFE_LIMIT_FACTOR;
      const n = Number(clean);
      if (!Number.isFinite(n) || n < 0 || n > 5) {
        throw new Error('Faktor batas aman kVARh harus berada antara 0 sampai 5 (default 0.62).');
      }
      return n;
    };

    try {
      const safeLimitFactor = parseSafeFactor(effectiveTariffInputs.safeLimitFactor);
      const nextConfig: EnergyTariffConfig = {
        waterPerM3: parseInput(effectiveTariffInputs.water),
        gasPerM3: parseInput(effectiveTariffInputs.gas),
        electricityBpPerKwh: parseInput(effectiveTariffInputs.bpKwh),
        electricityLbpPerKwh: parseInput(effectiveTariffInputs.lbpKwh),
        electricityPerKvarh: parseInput(effectiveTariffInputs.kvarh),
        kvarhSafeLimitFactor: safeLimitFactor,
      };

      const res = await saveTariffsMut.mutateAsync({
        tariffs: nextConfig,
        callerRole: currentUser?.role,
      });
      setTariffDraft(null);
      setFeedback(
        res.persistedToDb
          ? 'Tarif Cost (BP, LBP, kVArh, Air, Gas) & faktor batas aman kVARh tersimpan ke Supabase & langsung aktif.'
          : 'Tarif Cost & faktor batas aman kVARh tersimpan untuk sesi browser Anda.'
      );
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan tarif energi.');
    }
  };

  const handleResetTariffs = async () => {
    setTariffDraft({
      water: '',
      gas: '',
      bpKwh: '',
      lbpKwh: '',
      kvarh: '',
      safeLimitFactor: String(DEFAULT_KVARH_SAFE_LIMIT_FACTOR),
    });
    try {
      await saveTariffsMut.mutateAsync({
        tariffs: DEFAULT_ENERGY_TARIFFS,
        callerRole: currentUser?.role,
      });
      setTariffDraft(null);
      setFeedback('Seluruh tarif biaya direset ke kosong & faktor batas aman kembali ke 0.62.');
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mereset tarif.');
    }
  };

  const handleSaveCtFactors = async () => {
    setFeedback(null);
    setErrorMsg(null);
    const nextMap: EnergyCtFactors = {};
    for (const m of electricityMeters) {
      const rawStr = ctDraft?.[m.code];
      const baseVal = getCtFactor(ctFactors, m.code, m.ct_factor, !ctFactorsConfigured);
      const parsed = rawStr !== undefined ? Number(rawStr.trim().replace(',', '.')) : baseVal;
      if (Number.isFinite(parsed) && parsed > 0 && parsed !== 1) {
        nextMap[m.code] = parsed;
      }
    }

    try {
      const res = await saveCtMut.mutateAsync({
        ctFactors: nextMap,
        allMeterCodes: energyItems.map((m) => m.code),
        callerRole: currentUser?.role,
      });
      setCtDraft(null);
      setFeedback(
        res.persistedToDb
          ? 'Faktor rasio CT meteran Listrik tersimpan ke Supabase & langsung diterapkan (Air & Gas tetap ×1).'
          : 'Faktor rasio CT meteran Listrik tersimpan untuk sesi perangkat ini.'
      );
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan faktor CT meteran.');
    }
  };

  const handleResetCtFactors = async () => {
    setCtDraft({});
    try {
      await saveCtMut.mutateAsync({
        ctFactors: {},
        allMeterCodes: energyItems.map((m) => m.code),
        callerRole: currentUser?.role,
      });
      setCtDraft(null);
      setFeedback('Seluruh faktor pengali CT meteran Listrik dikembalikan ke ×1.');
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mereset faktor CT.');
    }
  };

  const handleAddCustomFormula = () => {
    const tabMeta = UTILITY_TABS.find((u) => u.id === utilityFilter) || UTILITY_TABS[0];
    const defaultCode = energyItems[0]?.code || 'PLN_BP';
    const newId = `custom_${utilityFilter}_${Date.now().toString(36)}`;
    mutateFormulas((list) => [
      ...list,
      {
        id: newId,
        name: `Metrik Custom ${list.filter((x) => x.utility === utilityFilter).length + 1}`,
        utility: utilityFilter,
        role: 'custom',
        unit: tabMeta.unit,
        isBuiltIn: false,
        description: 'Rumus custom tambahan',
        terms: [
          {
            id: `${newId}-t1`,
            op: '+',
            sourceType: 'item',
            refCode: defaultCode,
            multiplier: 1,
          },
        ],
      },
    ]);
  };

  const handleSaveFormulas = async () => {
    setFeedback(null);
    setErrorMsg(null);
    try {
      const res = await saveFormulasMut.mutateAsync({
        formulas: workingFormulas,
        callerRole: currentUser?.role,
      });
      setFormulaDraft(null);
      setFeedback(
        res.persistedToDb
          ? 'Konfigurasi rumus custom energi tersimpan ke Supabase & seluruh KPI langsung diperbarui.'
          : 'Konfigurasi rumus tersimpan secara lokal untuk simulasi perangkat ini.'
      );
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan konfigurasi rumus.');
    }
  };

  const handleResetDefaultFormulas = () => {
    if (!window.confirm('Kembalikan seluruh rumus Air, Gas, dan Listrik ke rumus standar LBI?')) {
      return;
    }
    setFormulaDraft(
      DEFAULT_ENERGY_FORMULAS.map((f) => ({ ...f, terms: f.terms.map((t) => ({ ...t })) }))
    );
    setFeedback('Draft dikembalikan ke rumus standar LBI. Klik Simpan Rumus untuk menerapkan.');
  };

  const isDirty = Boolean(tariffDraft || formulaDraft || ctDraft);

  const feedbackBanners = (
    <>
      {feedback && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-500/35 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <FlaticonIcon name="check-circle" variant="sr" size="sm" />
          <span>{feedback}</span>
        </div>
      )}

      {errorMsg && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-500/35 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
          <FlaticonIcon name="triangle-warning" variant="sr" size="sm" />
          <span>{errorMsg}</span>
        </div>
      )}
    </>
  );

  return (
    <DraggableModal
      open={open}
      onClose={handleClose}
      title="Pengaturan Tarif (BP / LBP / kVArh), Faktor CT & Rumus"
      icon="settings-sliders"
      size="xl"
      isDirty={isDirty}
      dirtyConfirmText="Perubahan pengaturan energi belum disimpan. Tutup modal ini?"
      activeTabId={activeTab}
      onTabChange={(id) => {
        setTabOverride(id as 'tariffs' | 'ct_factors' | 'formulas');
        setFeedback(null);
        setErrorMsg(null);
      }}
      footerLeft={
        <span className="text-[11px] text-slate-500 dark:text-slate-400">
          {canEditGlobal
            ? 'Disimpan global ke Supabase untuk semua pengguna (Super Admin & Admin).'
            : 'Mode simulasi lokal: hanya Super Admin / Admin yang dapat menyimpan konfigurasi global.'}
        </span>
      }
      footer={
        <>
          <TactileButton variant="obsidian" onClick={handleClose} className="px-3.5 py-2 text-xs">
            Tutup
          </TactileButton>
          {activeTab === 'tariffs' && (
            <TactileButton
              variant="gold"
              icon="disk"
              iconVariant="sr"
              iconSize="sm"
              disabled={saveTariffsMut.isPending}
              onClick={() => void handleSaveTariffs()}
              className="px-4 py-2 text-xs font-semibold"
            >
              {saveTariffsMut.isPending ? 'Menyimpan...' : 'Simpan Tarif Cost'}
            </TactileButton>
          )}
          {activeTab === 'ct_factors' && (
            <TactileButton
              variant="gold"
              icon="disk"
              iconVariant="sr"
              iconSize="sm"
              disabled={saveCtMut.isPending}
              onClick={() => void handleSaveCtFactors()}
              className="px-4 py-2 text-xs font-semibold"
            >
              {saveCtMut.isPending ? 'Menyimpan...' : 'Simpan Faktor CT'}
            </TactileButton>
          )}
          {activeTab === 'formulas' && (
            <TactileButton
              variant="gold"
              icon="disk"
              iconVariant="sr"
              iconSize="sm"
              disabled={saveFormulasMut.isPending}
              onClick={() => void handleSaveFormulas()}
              className="px-4 py-2 text-xs font-semibold"
            >
              {saveFormulasMut.isPending ? 'Menyimpan...' : 'Simpan Rumus Energi'}
            </TactileButton>
          )}
        </>
      }
      tabs={[
        {
          id: 'tariffs',
          label: 'Tarif BP / LBP / kVArh',
          icon: 'shopping-cart',
          content: (
            <div className="space-y-4">
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => void handleResetTariffs()}
                  className="px-2.5 py-1 rounded-lg text-[11px] bg-white dark:bg-[#152033] text-[#475569] dark:text-slate-400 border border-slate-200 dark:border-slate-700/60 hover:text-[#0f172a] dark:hover:text-[#f8fafc] cursor-pointer"
                >
                  Reset Tarif ke Kosong
                </button>
              </div>
              {feedbackBanners}
            <div className="p-3.5 rounded-xl bg-white dark:bg-[#152033] border border-sky-500/30 text-xs text-slate-700 dark:text-slate-300 flex items-start gap-2.5">
              <span
                className="w-5 h-5 rounded-full bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-400/40 inline-flex items-center justify-center text-[11px] font-bold shrink-0 mt-0.5"
                aria-hidden="true"
              >
                i
              </span>
              <div className="space-y-1">
                <p className="font-medium text-[#0f172a] dark:text-[#f8fafc]">{COST_INFO_TOOLTIP}</p>
                <p className="text-[11px] text-[#475569] dark:text-slate-400">
                  Mapping tarif aktif: <strong>BP</strong> mencakup meter <code>*_BP</code> &amp;{' '}
                  <code>*_T2</code>; <strong>LBP</strong> mencakup <code>*_LBP</code> &amp;{' '}
                  <code>*_T1</code>; <strong>kVArh</strong> dihitung terpisah.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {/* Listrik kWh BP */}
              <div className="bg-white dark:bg-[#152033] p-4 rounded-2xl border border-amber-500/25 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                    Tarif kWh BP (Rp / kWh)
                  </label>
                  <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">BP · T2</span>
                </div>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={effectiveTariffInputs.bpKwh}
                  onChange={(e) =>
                    setTariffDraft({ ...effectiveTariffInputs, bpKwh: e.target.value })
                  }
                  placeholder="Contoh: 1550"
                  className="luxury-input w-full px-3 py-2 rounded-xl text-sm font-mono tabular-nums"
                />
                <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  Pemakaian BP: {Math.max(0, liveElecSplit.bp).toLocaleString('id-ID', { maximumFractionDigits: 1 })} kWh →{' '}
                  <strong className="text-[#0f172a] dark:text-[#f8fafc]">
                    {Number(effectiveTariffInputs.bpKwh) > 0
                      ? formatRupiah(Math.max(0, liveElecSplit.bp) * Number(effectiveTariffInputs.bpKwh))
                      : 'Belum diisi'}
                  </strong>
                </p>
              </div>

              {/* Listrik kWh LBP */}
              <div className="bg-white dark:bg-[#152033] p-4 rounded-2xl border border-emerald-500/25 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                    Tarif kWh LBP (Rp / kWh)
                  </label>
                  <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">LBP · T1</span>
                </div>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={effectiveTariffInputs.lbpKwh}
                  onChange={(e) =>
                    setTariffDraft({ ...effectiveTariffInputs, lbpKwh: e.target.value })
                  }
                  placeholder="Contoh: 1114"
                  className="luxury-input w-full px-3 py-2 rounded-xl text-sm font-mono tabular-nums"
                />
                <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  Pemakaian LBP: {Math.max(0, liveElecSplit.lbp).toLocaleString('id-ID', { maximumFractionDigits: 1 })} kWh →{' '}
                  <strong className="text-[#0f172a] dark:text-[#f8fafc]">
                    {Number(effectiveTariffInputs.lbpKwh) > 0
                      ? formatRupiah(Math.max(0, liveElecSplit.lbp) * Number(effectiveTariffInputs.lbpKwh))
                      : 'Belum diisi'}
                  </strong>
                </p>
              </div>

              {/* Listrik kVArh (Denda Kelebihan kVARh LBI 1 + LBI 2) */}
              <div className="bg-white dark:bg-[#152033] p-4 rounded-2xl border border-teal-500/25 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-teal-700 dark:text-teal-300">
                    Tarif Kelebihan kVARh (Rp / kVARh)
                  </label>
                  <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">Denda kVARh</span>
                </div>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={effectiveTariffInputs.kvarh}
                  onChange={(e) =>
                    setTariffDraft({ ...effectiveTariffInputs, kvarh: e.target.value })
                  }
                  placeholder="Contoh: 1114"
                  className="luxury-input w-full px-3 py-2 rounded-xl text-sm font-mono tabular-nums"
                />
                <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  Kelebihan LBI 1+2:{' '}
                  {liveReactivePreview.totalExcess.toLocaleString('id-ID', {
                    maximumFractionDigits: 1,
                  })}{' '}
                  kVARh →{' '}
                  <strong
                    className={
                      liveReactivePreview.totalExcess > 0 ? 'text-amber-800 dark:text-amber-300' : 'text-emerald-700 dark:text-emerald-300'
                    }
                  >
                    {liveReactivePreview.totalExcess === 0
                      ? 'Bebas Denda'
                      : liveReactivePreview.totalCost !== null
                      ? formatRupiah(liveReactivePreview.totalCost)
                      : 'Tarif belum diisi'}
                  </strong>
                </p>
              </div>

              {/* Faktor Batas Aman kVARh (faktor_batas_aman) */}
              <div className="bg-white dark:bg-[#152033] p-4 rounded-2xl border border-amber-400/60 dark:border-[#f59e0b]/40 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                    Faktor Batas Aman kVARh
                  </label>
                  <span className="text-[10px] font-mono text-[#475569] dark:text-slate-400">faktor_batas_aman</span>
                </div>
                <input
                  type="number"
                  min={0}
                  max={5}
                  step="0.01"
                  value={effectiveTariffInputs.safeLimitFactor}
                  onChange={(e) =>
                    setTariffDraft({ ...effectiveTariffInputs, safeLimitFactor: e.target.value })
                  }
                  placeholder="0.62"
                  className="luxury-input w-full px-3 py-2 rounded-xl text-sm font-mono tabular-nums"
                />
                <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums leading-snug">
                  Batas Aman ={' '}
                  <strong className="text-[#0f172a] dark:text-[#f8fafc]">{liveDraftSafeFactor} × Total kWh</strong> (default PLN 0.62 untuk Cos Phi 0,85).
                </p>
              </div>

              {/* Air */}
              <div className="bg-white dark:bg-[#152033] p-4 rounded-2xl border border-sky-500/25 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-sky-700 dark:text-sky-300">Tarif Air (Rp / m³)</label>
                  <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">Water</span>
                </div>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={effectiveTariffInputs.water}
                  onChange={(e) =>
                    setTariffDraft({ ...effectiveTariffInputs, water: e.target.value })
                  }
                  placeholder="Contoh: 12500"
                  className="luxury-input w-full px-3 py-2 rounded-xl text-sm font-mono tabular-nums"
                />
                <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  Pemakaian: {(livePreviewValues.water_total ?? 0).toLocaleString('id-ID', { maximumFractionDigits: 1 })} m³ →{' '}
                  <strong className="text-[#0f172a] dark:text-[#f8fafc]">
                    {Number(effectiveTariffInputs.water) > 0
                      ? formatRupiah(
                          Math.max(0, livePreviewValues.water_total ?? 0) *
                            Number(effectiveTariffInputs.water)
                        )
                      : 'Belum diisi'}
                  </strong>
                </p>
              </div>

              {/* Gas */}
              <div className="bg-white dark:bg-[#152033] p-4 rounded-2xl border border-orange-500/25 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-orange-700 dark:text-orange-300">Tarif Gas (Rp / m³)</label>
                  <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">Gas</span>
                </div>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={effectiveTariffInputs.gas}
                  onChange={(e) =>
                    setTariffDraft({ ...effectiveTariffInputs, gas: e.target.value })
                  }
                  placeholder="Contoh: 7800"
                  className="luxury-input w-full px-3 py-2 rounded-xl text-sm font-mono tabular-nums"
                />
                <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  Pemakaian: {(livePreviewValues.gas_total ?? 0).toLocaleString('id-ID', { maximumFractionDigits: 1 })} m³ →{' '}
                  <strong className="text-[#0f172a] dark:text-[#f8fafc]">
                    {Number(effectiveTariffInputs.gas) > 0
                      ? formatRupiah(
                          Math.max(0, livePreviewValues.gas_total ?? 0) *
                            Number(effectiveTariffInputs.gas)
                        )
                      : 'Belum diisi'}
                  </strong>
                </p>
              </div>
            </div>
            </div>
          ),
        },
        {
          id: 'ct_factors',
          label: 'Faktor Rasio CT',
          icon: 'pulse',
          content: (
            <div className="space-y-4">
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => void handleResetCtFactors()}
                  className="px-2.5 py-1 rounded-lg text-[11px] bg-white dark:bg-[#152033] text-[#475569] dark:text-slate-400 border border-slate-200 dark:border-slate-700/60 hover:text-[#0f172a] dark:hover:text-[#f8fafc] cursor-pointer"
                >
                  Reset Semua CT ke ×1
                </button>
              </div>
              {feedbackBanners}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-[#475569] dark:text-slate-400">
                Pemakaian riil dihitung dengan rumus{' '}
                <strong className="text-[#0f172a] dark:text-[#f8fafc]">(Stand Sekarang − Stand Sebelumnya) × Faktor CT</strong>.
                Faktor CT <strong className="text-emerald-700 dark:text-emerald-300">hanya berlaku pada meter Listrik (kWh/kVArh)</strong> dan tidak pernah mengalikan meter Air maupun Gas.
              </p>
              <div className="relative w-full sm:w-56">
                <FlaticonIcon
                  name="search"
                  size="xs"
                  className="text-slate-500 dark:text-slate-400 absolute left-2.5 top-2.5 pointer-events-none"
                />
                <input
                  type="text"
                  value={ctSearch}
                  onChange={(e) => setCtSearch(e.target.value)}
                  placeholder="Cari meteran..."
                  className="luxury-input w-full pl-8 pr-2.5 py-1.5 rounded-lg text-xs"
                />
              </div>
            </div>

            <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 overflow-hidden">
              <div className="max-h-[380px] overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-50 dark:bg-[#0b1220] border-b border-slate-200 dark:border-slate-700/60 text-[11px] text-[#475569] dark:text-slate-400">
                    <tr>
                      <th className="px-3.5 py-2.5 font-medium">Titik Meteran</th>
                      <th className="px-3.5 py-2.5 font-medium">Grup / Tarif</th>
                      <th className="px-3.5 py-2.5 font-medium text-right">Faktor CT (×)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
                    {filteredCtMeters.map((m) => {
                      const savedVal = getCtFactor(
                        ctFactors,
                        m.code,
                        m.ct_factor,
                        !ctFactorsConfigured
                      );
                      const inputVal =
                        ctDraft && ctDraft[m.code] !== undefined
                          ? ctDraft[m.code]
                          : String(savedVal);
                      const badge = getElectricityTariffBadge(m.code);

                      return (
                        <tr key={m.code} className="hover:bg-slate-50 dark:hover:bg-white/[0.02]">
                          <td className="px-3.5 py-2">
                            <p className="font-medium text-[#0f172a] dark:text-[#f8fafc]">{m.name}</p>
                            <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400">{m.code}</p>
                          </td>
                          <td className="px-3.5 py-2 text-[11px] text-[#475569] dark:text-slate-400">
                            {m.group_name}
                            {badge && (
                              <span className="ml-1.5 px-1.5 py-0.5 rounded bg-slate-100/80 dark:bg-white/[0.05] text-[10px] font-mono text-slate-700 dark:text-slate-200">
                                {badge}
                              </span>
                            )}
                          </td>
                          <td className="px-3.5 py-2 text-right">
                            <input
                              type="number"
                              min={0.01}
                              step="any"
                              value={inputVal}
                              onChange={(e) =>
                                setCtDraft((prev) => ({
                                  ...(prev ?? {}),
                                  [m.code]: e.target.value,
                                }))
                              }
                              className="luxury-input w-24 px-2.5 py-1 rounded-lg text-xs font-mono text-right"
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
            </div>
          ),
        },
        {
          id: 'formulas',
          label: 'Custom Rumus',
          icon: 'settings-sliders',
          content: (
            <div className="space-y-4">
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleResetDefaultFormulas}
                  className="px-2.5 py-1 rounded-lg text-[11px] bg-white dark:bg-[#152033] text-[#475569] dark:text-slate-400 border border-slate-200 dark:border-slate-700/60 hover:text-[#0f172a] dark:hover:text-[#f8fafc] cursor-pointer"
                >
                  Reset ke Rumus Standar LBI
                </button>
              </div>
              {feedbackBanners}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {UTILITY_TABS.map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => setUtilityFilter(u.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                      utilityFilter === u.id
                        ? 'bg-slate-100 dark:bg-[#1e293b] border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                        : 'bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                    }`}
                  >
                    {u.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={handleAddCustomFormula}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-[#1e293b] text-amber-700 dark:text-amber-300 border border-amber-400/60 dark:border-[#f59e0b]/40 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 cursor-pointer"
              >
                <FlaticonIcon name="plus-small" size="sm" />
                Tambah Item / Metrik Custom
              </button>
            </div>

            <p className="text-[11px] text-[#475569] dark:text-slate-400">
              Susun rumus bebas untuk tiap metrik (termasuk penyesuaian <strong>kWh PLN Pusat</strong> atau penggabungan panel). Pemetaan tarif aktif: <strong>T1 = LBP</strong>, <strong>T2 = BP</strong>.
            </p>

            {utilityFilter === 'electricity_kvarh' && (
              <div className="p-3 rounded-xl bg-white dark:bg-[#152033] border border-amber-400/60 dark:border-[#f59e0b]/40 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-700 dark:text-slate-300 tabular-nums">
                  Parameter <code className="text-amber-800 dark:text-amber-300">faktor_batas_aman</code> aktif:{' '}
                  <strong className="font-mono text-[#0f172a] dark:text-[#f8fafc]">
                    × {liveDraftSafeFactor}
                  </strong>{' '}
                  (Batas Aman kVARh = {liveDraftSafeFactor} × Total kWh per gedung LBI 1 &amp; LBI 2).
                </span>
                <button
                  type="button"
                  onClick={() => setTabOverride('tariffs')}
                  className="text-[11px] font-medium text-amber-700 dark:text-amber-300 hover:underline cursor-pointer"
                >
                  Ubah di Tab Tarif →
                </button>
              </div>
            )}

            <div className="space-y-3">
              {visibleFormulas.map((formula) => {
                const liveVal = livePreviewValues[formula.id] ?? 0;
                const readable = buildFormulaReadableString(
                  formula,
                  itemNameByCode,
                  formulaNameById
                );

                return (
                  <div
                    key={formula.id}
                    className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex-1 min-w-[200px] space-y-1">
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={formula.name}
                            onChange={(e) =>
                              mutateFormulas((list) =>
                                list.map((f) =>
                                  f.id === formula.id ? { ...f, name: e.target.value } : f
                                )
                              )
                            }
                            className="luxury-input px-2.5 py-1 rounded-lg text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] w-full max-w-xs"
                          />
                          <span className="px-2 py-0.5 rounded bg-slate-100/80 dark:bg-white/[0.05] text-[10px] font-mono text-[#475569] dark:text-slate-400">
                            {formula.role === 'total'
                              ? 'TOTAL UTAMA'
                              : formula.role === 'area'
                              ? 'AREA'
                              : formula.role === 'breakdown'
                              ? 'BREAKDOWN'
                              : 'CUSTOM'}
                          </span>
                        </div>
                        <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 break-words">
                          {readable}
                        </p>
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0">
                        <div className="text-right">
                          <p className="text-[10px] text-slate-500 dark:text-slate-400">Pratinjau Periode</p>
                          <p className="text-sm font-semibold font-mono tabular-nums text-amber-800 dark:text-amber-300">
                            {liveVal.toLocaleString('id-ID', { maximumFractionDigits: 2 })}{' '}
                            <span className="text-[10px] font-normal text-[#475569] dark:text-slate-400">
                              {formula.unit}
                            </span>
                          </p>
                        </div>

                        {!formula.isBuiltIn && (
                          <button
                            type="button"
                            onClick={() =>
                              mutateFormulas((list) => list.filter((f) => f.id !== formula.id))
                            }
                            title="Hapus metrik custom"
                            className="w-7 h-7 rounded-lg bg-red-50 dark:bg-red-500/15 border border-red-500/30 text-red-700 dark:text-red-300 hover:bg-red-500/20 inline-flex items-center justify-center cursor-pointer"
                          >
                            <FlaticonIcon name="trash" size="xs" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="space-y-2">
                      {formula.terms.map((term, idx) => (
                        <div
                          key={term.id}
                          className="grid grid-cols-12 gap-2 items-center bg-slate-50 dark:bg-[#0b1220] p-2 rounded-xl border border-slate-200 dark:border-slate-700/60"
                        >
                          <SearchableSelect
                            value={term.op}
                            onChange={(val) =>
                              mutateFormulas((list) =>
                                list.map((f) =>
                                  f.id === formula.id
                                    ? {
                                        ...f,
                                        terms: f.terms.map((t) =>
                                          t.id === term.id
                                            ? { ...t, op: val as FormulaOp }
                                            : t
                                        ),
                                      }
                                    : f
                                )
                              )
                            }
                            className="col-span-3 sm:col-span-2 luxury-input px-2 py-1.5 rounded-lg text-[11px] font-mono"
                          >
                            {OPS.map((op) => (
                              <option
                                key={op.value}
                                value={op.value}
                                disabled={idx === 0 && (op.value === '*' || op.value === '/')}
                              >
                                {op.label}
                              </option>
                            ))}
                          </SearchableSelect>

                          <SearchableSelect
                            value={term.sourceType}
                            onChange={(val) => {
                              const nextType = val as FormulaSourceType;
                              mutateFormulas((list) =>
                                list.map((f) =>
                                  f.id === formula.id
                                    ? {
                                        ...f,
                                        terms: f.terms.map((t) =>
                                          t.id === term.id
                                            ? {
                                                ...t,
                                                sourceType: nextType,
                                                refCode:
                                                  nextType === 'item'
                                                    ? energyItems[0]?.code || ''
                                                    : nextType === 'formula'
                                                    ? workingFormulas.find((x) => x.id !== formula.id)
                                                        ?.id || ''
                                                    : '',
                                                constantValue: nextType === 'constant' ? 1 : 0,
                                              }
                                            : t
                                        ),
                                      }
                                    : f
                                )
                              );
                            }}
                            className="col-span-4 sm:col-span-2 luxury-input px-2 py-1.5 rounded-lg text-[11px]"
                          >
                            <option value="item">Titik Meter</option>
                            <option value="formula">Hasil Rumus</option>
                            <option value="constant">Angka</option>
                          </SearchableSelect>

                          <div className="col-span-5 sm:col-span-5">
                            {term.sourceType === 'constant' ? (
                              <input
                                type="number"
                                step="any"
                                value={term.constantValue ?? 0}
                                onChange={(e) =>
                                  mutateFormulas((list) =>
                                    list.map((f) =>
                                      f.id === formula.id
                                        ? {
                                            ...f,
                                            terms: f.terms.map((t) =>
                                              t.id === term.id
                                                ? { ...t, constantValue: Number(e.target.value) || 0 }
                                                : t
                                            ),
                                          }
                                        : f
                                    )
                                  )
                                }
                                className="luxury-input w-full px-2.5 py-1.5 rounded-lg text-[11px] font-mono"
                              />
                            ) : term.sourceType === 'formula' ? (
                              <SearchableSelect
                                value={term.refCode}
                                onChange={(val) =>
                                  mutateFormulas((list) =>
                                    list.map((f) =>
                                      f.id === formula.id
                                        ? {
                                            ...f,
                                            terms: f.terms.map((t) =>
                                              t.id === term.id
                                                ? { ...t, refCode: val }
                                                : t
                                            ),
                                          }
                                        : f
                                    )
                                  )
                                }
                                className="luxury-input w-full px-2 py-1.5 rounded-lg text-[11px]"
                              >
                                {workingFormulas
                                  .filter((other) => other.id !== formula.id)
                                  .map((other) => (
                                    <option key={other.id} value={other.id}>
                                      [{other.name}] ({other.unit})
                                    </option>
                                  ))}
                              </SearchableSelect>
                            ) : (
                              <SearchableSelect
                                value={term.refCode}
                                onChange={(val) =>
                                  mutateFormulas((list) =>
                                    list.map((f) =>
                                      f.id === formula.id
                                        ? {
                                            ...f,
                                            terms: f.terms.map((t) =>
                                              t.id === term.id
                                                ? { ...t, refCode: val }
                                                : t
                                            ),
                                          }
                                        : f
                                    )
                                  )
                                }
                                className="luxury-input w-full px-2 py-1.5 rounded-lg text-[11px]"
                              >
                                {energyItems.map((it) => (
                                  <option key={it.code} value={it.code}>
                                    {it.name} ({it.code})
                                  </option>
                                ))}
                              </SearchableSelect>
                            )}
                          </div>

                          <div className="col-span-9 sm:col-span-2 flex items-center gap-1">
                            {term.sourceType !== 'constant' && (
                              <>
                                <span className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">×</span>
                                <input
                                  type="number"
                                  step="any"
                                  value={term.multiplier}
                                  title="Faktor pengali (default 1)"
                                  onChange={(e) =>
                                    mutateFormulas((list) =>
                                      list.map((f) =>
                                        f.id === formula.id
                                          ? {
                                              ...f,
                                              terms: f.terms.map((t) =>
                                                t.id === term.id
                                                  ? {
                                                      ...t,
                                                      multiplier:
                                                        e.target.value === ''
                                                          ? 1
                                                          : Number(e.target.value),
                                                    }
                                                  : t
                                              ),
                                            }
                                          : f
                                      )
                                    )
                                  }
                                  className="luxury-input w-full px-2 py-1.5 rounded-lg text-[11px] font-mono"
                                />
                              </>
                            )}
                          </div>

                          <div className="col-span-3 sm:col-span-1 flex justify-end">
                            <button
                              type="button"
                              onClick={() =>
                                mutateFormulas((list) =>
                                  list.map((f) =>
                                    f.id === formula.id
                                      ? {
                                          ...f,
                                          terms: f.terms.filter((t) => t.id !== term.id),
                                        }
                                      : f
                                  )
                                )
                              }
                              title="Hapus baris suku"
                              className="w-7 h-7 rounded-lg bg-slate-100/80 dark:bg-white/[0.05] hover:bg-red-500/15 text-[#475569] dark:text-slate-400 hover:text-red-600 dark:hover:text-red-300 inline-flex items-center justify-center cursor-pointer"
                            >
                              <FlaticonIcon name="cross-small" size="sm" />
                            </button>
                          </div>
                        </div>
                      ))}

                      <button
                        type="button"
                        onClick={() =>
                          mutateFormulas((list) =>
                            list.map((f) =>
                              f.id === formula.id
                                ? {
                                    ...f,
                                    terms: [
                                      ...f.terms,
                                      {
                                        id: `${formula.id}-t${Date.now().toString(36)}`,
                                        op: '+',
                                        sourceType: 'item',
                                        refCode: energyItems[0]?.code || 'PLN_BP',
                                        multiplier: 1,
                                      },
                                    ],
                                  }
                                : f
                            )
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] text-slate-700 dark:text-slate-300 bg-slate-100/80 dark:bg-white/[0.05] hover:bg-slate-100 dark:hover:bg-white/[0.08] border border-slate-200 dark:border-slate-700/60 cursor-pointer"
                      >
                        <FlaticonIcon name="plus-small" size="xs" />
                        Tambah Suku (+ / − / × / ÷)
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          ),
        },
      ]}
    />
  );
};
