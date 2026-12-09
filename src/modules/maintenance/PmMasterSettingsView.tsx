import React, { useMemo, useState } from 'react';
import type { MasterAssetFull } from '../../hooks/useMasterDatabaseQueries';
import {
  useDeletePmPlan,
  useSavePmChecklistTemplate,
  useSavePmPlan,
  type PmChecklistTemplate,
  type PmFrequency,
  type PmHistoryRecord,
  type PmPlanRecord,
} from '../../hooks/useMaintenanceQueries';
import { resolveEffectiveFrequency } from '../../utils/pmScheduleEngine';
import { useTabStore } from '../../stores/useTabStore';
import { formatMonthYearId } from '../../lib/dateFormat';
import { InstantSearchInput } from '../../components/ui/InstantSearchInput';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { PmScheduleQrPrintModal } from './PmScheduleQrPrintModal';
import { PmSortableTh } from '../../components/maintenance/PmSortableHeader';
import {
  applySortDirection,
  getFrequencyRank,
  naturalCompare,
  toggleSortState,
  type SortDirection,
  type TableSortState,
} from '../../utils/pmNaturalSort';

type PlanSortKey = 'kode' | 'mesin' | 'lokasi' | 'frekuensi' | 'hari' | 'pic';

interface PmMasterSettingsViewProps {
  assets: MasterAssetFull[];
  plans: PmPlanRecord[];
  histories: PmHistoryRecord[];
  templates: PmChecklistTemplate[];
  currentPeriod: string;
  canOperate: boolean;
}

type MasterSubTab = 'plans' | 'qr_a4' | 'templates';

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

export const PmMasterSettingsView: React.FC<PmMasterSettingsViewProps> = ({
  assets,
  plans,
  histories,
  templates,
  currentPeriod,
  canOperate,
}) => {
  const savePlan = useSavePmPlan();
  const deletePlan = useDeletePmPlan();
  const saveTemplate = useSavePmChecklistTemplate();
  const openPmChecklistTab = useTabStore((s) => s.openPmChecklistTab);

  const [subTab, setSubTab] = useState<MasterSubTab>('plans');

  // --- Sub-tab 1: Daftar Plan PM (Instant Search by Nama Mesin, Frekuensi, PIC/Shift) ---
  const [planSearch, setPlanSearch] = useState('');
  const [planFreqFilter, setPlanFreqFilter] = useState<'all' | PmFrequency>('all');
  const [planLokFilter, setPlanLokFilter] = useState('Semua Lokasi');
  const [planSort, setPlanSort] = useState<TableSortState<PlanSortKey>>({
    key: 'kode',
    dir: 'asc',
  });
  const [planDrawerOpen, setPlanDrawerOpen] = useState(false);

  const handlePlanSort = (key: PlanSortKey, explicitDir?: SortDirection) => {
    setPlanSort((prev) => toggleSortState(prev, key, explicitDir));
  };
  const [planForm, setPlanForm] = useState<Partial<PmPlanRecord>>({
    lokasi: 'Mesin LBI 1',
    mesin: '',
    asset_id: null,
    frekuensi: 'Bulanan',
    hari_pelaksanaan: 'Bebas',
    catatan: '',
    is_active: true,
  });

  // --- Sub-tab 2: Cetak QR A4 (Instant Search by Nama Mesin / Kode Aset + Multi-Select) ---
  const [qrSearch, setQrSearch] = useState('');
  const [qrLokFilter, setQrLokFilter] = useState('Semua Lokasi');
  const [selectedQrPlanIds, setSelectedQrPlanIds] = useState<Record<string, boolean>>({});
  const [qrPrintModalOpen, setQrPrintModalOpen] = useState(false);

  // --- Sub-tab 3: Template Checklist ---
  const [tplSearch, setTplSearch] = useState('');
  const [tplMesinKunci, setTplMesinKunci] = useState('');
  const [tplPertanyaan, setTplPertanyaan] = useState('');
  const [tplTipe, setTplTipe] = useState<'ok_ng' | 'angka' | 'teks'>('ok_ng');
  const [tplSatuan, setTplSatuan] = useState('');
  const [tplModalOpen, setTplModalOpen] = useState(false);

  // Index latest PIC / Shift per machine from pm_histories for PIC/Shift search in Daftar Plan
  const latestPicByKey = useMemo(() => {
    const map = new Map<string, { pic: string; shiftLabel: string }>();
    for (const h of histories) {
      const k = `${h.lokasi.trim().toLowerCase()}|${h.mesin.trim().toLowerCase()}`;
      if (map.has(k)) continue;
      const pic = [h.teknisi_1, h.teknisi_2, h.teknisi_3].filter(Boolean).join(', ');
      const shiftLabel = h.shift ? `Shift ${h.shift}` : '';
      if (pic || shiftLabel) {
        map.set(k, { pic, shiftLabel });
      }
    }
    return map;
  }, [histories]);

  // Index asset metadata by (id) & (lokasi|asset_name)
  const assetMatcher = useMemo(() => {
    const byId = new Map<string, MasterAssetFull>();
    const byKey = new Map<string, MasterAssetFull>();
    for (const a of assets) {
      byId.set(a.id, a);
      byKey.set(`${a.lokasi.trim().toLowerCase()}|${a.asset_name.trim().toLowerCase()}`, a);
    }
    return { byId, byKey };
  }, [assets]);

  const enrichedPlans = useMemo(() => {
    return plans
      .filter((p) => p.is_active)
      .map((p) => {
        const key = `${p.lokasi.trim().toLowerCase()}|${p.mesin.trim().toLowerCase()}`;
        const asset = (p.asset_id ? assetMatcher.byId.get(p.asset_id) : null) || assetMatcher.byKey.get(key) || null;
        const picInfo = latestPicByKey.get(key);
        const effFreq = resolveEffectiveFrequency(p.frekuensi, p.catatan);
        return {
          plan: p,
          asset,
          assetCode: asset?.asset_code || p.plan_code,
          effFreq,
          picText: picInfo?.pic || '',
          shiftText: picInfo?.shiftLabel || '',
        };
      });
  }, [plans, assetMatcher, latestPicByKey]);

  // Filtered & Sorted Daftar Plan (Instant Search + Natural Sort Up/Down)
  const filteredPlans = useMemo(() => {
    const q = planSearch.trim().toLowerCase();
    const list = enrichedPlans.filter((item) => {
      if (planLokFilter !== 'Semua Lokasi' && item.plan.lokasi !== planLokFilter) return false;
      if (planFreqFilter !== 'all' && item.effFreq !== planFreqFilter && item.plan.frekuensi !== planFreqFilter) {
        return false;
      }
      if (!q) return true;
      return (
        item.plan.mesin.toLowerCase().includes(q) ||
        item.assetCode.toLowerCase().includes(q) ||
        item.effFreq.toLowerCase().includes(q) ||
        item.plan.frekuensi.toLowerCase().includes(q) ||
        item.picText.toLowerCase().includes(q) ||
        item.shiftText.toLowerCase().includes(q) ||
        (item.plan.hari_pelaksanaan || '').toLowerCase().includes(q) ||
        (item.plan.catatan || '').toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      let cmp = 0;
      switch (planSort.key) {
        case 'kode':
          cmp =
            naturalCompare(a.plan.plan_code, b.plan.plan_code) ||
            naturalCompare(a.assetCode, b.assetCode);
          break;
        case 'mesin':
          cmp =
            naturalCompare(a.plan.mesin, b.plan.mesin) ||
            naturalCompare(a.assetCode, b.assetCode);
          break;
        case 'lokasi':
          cmp = naturalCompare(a.plan.lokasi, b.plan.lokasi);
          break;
        case 'frekuensi':
          cmp =
            getFrequencyRank(a.effFreq) - getFrequencyRank(b.effFreq) ||
            naturalCompare(a.effFreq, b.effFreq);
          break;
        case 'hari':
          cmp = naturalCompare(
            a.plan.hari_pelaksanaan || 'Bebas',
            b.plan.hari_pelaksanaan || 'Bebas'
          );
          break;
        case 'pic':
          cmp = naturalCompare(
            `${a.picText} ${a.shiftText}`.trim(),
            `${b.picText} ${b.shiftText}`.trim()
          );
          break;
      }
      if (cmp !== 0) return applySortDirection(cmp, planSort.dir);
      return naturalCompare(a.plan.mesin, b.plan.mesin);
    });
  }, [enrichedPlans, planLokFilter, planFreqFilter, planSearch, planSort]);

  // Filtered QR A4 candidates (Instant Search: Nama Mesin atau Kode Aset)
  const filteredQrItems = useMemo(() => {
    const q = qrSearch.trim().toLowerCase();
    return enrichedPlans.filter((item) => {
      if (qrLokFilter !== 'Semua Lokasi' && item.plan.lokasi !== qrLokFilter) return false;
      if (!q) return true;
      return (
        item.plan.mesin.toLowerCase().includes(q) ||
        item.assetCode.toLowerCase().includes(q) ||
        (item.asset?.asset_name || '').toLowerCase().includes(q) ||
        item.plan.plan_code.toLowerCase().includes(q)
      );
    });
  }, [enrichedPlans, qrLokFilter, qrSearch]);

  const selectedQrPlans = useMemo(() => {
    const picked = enrichedPlans.filter((item) => selectedQrPlanIds[item.plan.id]).map((i) => i.plan);
    return picked.length > 0 ? picked : filteredQrItems.map((i) => i.plan);
  }, [enrichedPlans, selectedQrPlanIds, filteredQrItems]);

  const selectedQrCount = useMemo(
    () => Object.values(selectedQrPlanIds).filter(Boolean).length,
    [selectedQrPlanIds]
  );

  const toggleQrSelection = (planId: string) => {
    setSelectedQrPlanIds((prev) => {
      const next = { ...prev };
      if (next[planId]) delete next[planId];
      else next[planId] = true;
      return next;
    });
  };

  const handleSelectAllFilteredQr = () => {
    setSelectedQrPlanIds((prev) => {
      const next = { ...prev };
      for (const item of filteredQrItems) next[item.plan.id] = true;
      return next;
    });
  };

  const filteredTemplates = useMemo(() => {
    const q = tplSearch.trim().toLowerCase();
    if (!q) return templates;
    return templates.filter(
      (t) =>
        t.mesin_kunci.toLowerCase().includes(q) ||
        t.pertanyaan.toLowerCase().includes(q) ||
        t.kode.toLowerCase().includes(q)
    );
  }, [templates, tplSearch]);

  return (
    <div className="space-y-4">
      {/* Sub-Navigation Pills di dalam Master & Pengaturan PM */}
      <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-2 flex flex-wrap items-center gap-1.5 shadow-[var(--shadow-luxury-card)]">
        <button
          type="button"
          onClick={() => setSubTab('plans')}
          className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 cursor-pointer transition-colors border ${
            subTab === 'plans'
              ? 'bg-[#D4AF37]/16 border-[#D4AF37]/45 text-[#F3DC99]'
              : 'bg-transparent border-transparent text-[#A1A1AA] hover:text-[#F8FAFC] hover:bg-white/[0.04]'
          }`}
        >
          <FlaticonIcon name="calendar-check" variant={subTab === 'plans' ? 'sr' : 'rr'} size="sm" />
          <span>Daftar Plan PM</span>
          <span className="px-1.5 py-0.5 rounded-md text-[10px] bg-[#0B0D12] text-[#A1A1AA] tabular-nums">
            {enrichedPlans.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('qr_a4')}
          className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 cursor-pointer transition-colors border ${
            subTab === 'qr_a4'
              ? 'bg-[#D4AF37]/16 border-[#D4AF37]/45 text-[#F3DC99]'
              : 'bg-transparent border-transparent text-[#A1A1AA] hover:text-[#F8FAFC] hover:bg-white/[0.04]'
          }`}
        >
          <FlaticonIcon name="qrcode" variant={subTab === 'qr_a4' ? 'sr' : 'rr'} size="sm" />
          <span>Cetak QR A4</span>
          {selectedQrCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-md text-[10px] bg-[#D4AF37]/25 text-[#F3DC99] tabular-nums">
              {selectedQrCount} dipilih
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setSubTab('templates')}
          className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 cursor-pointer transition-colors border ${
            subTab === 'templates'
              ? 'bg-[#D4AF37]/16 border-[#D4AF37]/45 text-[#F3DC99]'
              : 'bg-transparent border-transparent text-[#A1A1AA] hover:text-[#F8FAFC] hover:bg-white/[0.04]'
          }`}
        >
          <FlaticonIcon name="clipboard-list-check" variant={subTab === 'templates' ? 'sr' : 'rr'} size="sm" />
          <span>Template Checklist</span>
          <span className="px-1.5 py-0.5 rounded-md text-[10px] bg-[#0B0D12] text-[#A1A1AA] tabular-nums">
            {templates.length}
          </span>
        </button>
      </div>

      {/* =================================================================== */}
      {/* 1. DAFTAR PLAN PM (Search Instan: Nama Mesin, Frekuensi, PIC/Shift) */}
      {/* =================================================================== */}
      {subTab === 'plans' && (
        <div className="space-y-3.5">
          <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
              <InstantSearchInput
                value={planSearch}
                onChange={setPlanSearch}
                placeholder="Cari nama mesin, frekuensi, atau PIC / Shift..."
                className="w-full sm:w-72"
              />
              <select
                value={planFreqFilter}
                onChange={(e) => setPlanFreqFilter(e.target.value as 'all' | PmFrequency)}
                className="luxury-input px-3 py-1.5 rounded-xl text-xs"
              >
                <option value="all">Semua Frekuensi ({enrichedPlans.length})</option>
                {FULL_FREQUENCIES.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
              <select
                value={planLokFilter}
                onChange={(e) => setPlanLokFilter(e.target.value)}
                className="luxury-input px-3 py-1.5 rounded-xl text-xs"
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
              onClick={() => {
                setPlanForm({
                  lokasi: 'Mesin LBI 1',
                  mesin: '',
                  asset_id: null,
                  frekuensi: 'Bulanan',
                  hari_pelaksanaan: 'Bebas',
                  catatan: '',
                  is_active: true,
                });
                setPlanDrawerOpen(true);
              }}
              icon="plus"
              iconVariant="sr"
              className="px-3.5 py-2 text-xs shrink-0"
            >
              Tambah Plan PM
            </TactileButton>
          </div>

          <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] overflow-hidden shadow-[var(--shadow-luxury-card)]">
            <div className="px-4 py-2.5 border-b border-white/[0.08] flex items-center justify-between text-xs">
              <span className="font-semibold text-[#F8FAFC]">
                Daftar Plan PM Aktif ({filteredPlans.length} dari {enrichedPlans.length})
              </span>
              <span className="text-[11px] text-[#71717A]">
                Pencarian mencakup Nama Mesin, Frekuensi, &amp; PIC/Shift terakhir
              </span>
            </div>
            {filteredPlans.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#71717A]">
                Tidak ada plan PM yang cocok dengan filter pencarian ini.
              </div>
            ) : (
              <div className="overflow-x-auto max-h-[calc(100vh-250px)] min-h-[380px] lenis-scroller">
                <table className="w-full text-xs border-collapse">
                  <thead className="sticky top-0 z-10 bg-[#141821]">
                    <tr className="text-[#A1A1AA] border-b border-white/[0.08]">
                      <PmSortableTh
                        label="Kode"
                        sortKey="kode"
                        activeSort={planSort}
                        onSort={handlePlanSort}
                        className="px-3 py-2"
                      />
                      <PmSortableTh
                        label="Mesin / Equipment"
                        sortKey="mesin"
                        activeSort={planSort}
                        onSort={handlePlanSort}
                        className="px-3 py-2"
                      />
                      <PmSortableTh
                        label="Lokasi"
                        sortKey="lokasi"
                        activeSort={planSort}
                        onSort={handlePlanSort}
                        className="px-3 py-2"
                      />
                      <PmSortableTh
                        label="Frekuensi"
                        sortKey="frekuensi"
                        activeSort={planSort}
                        onSort={handlePlanSort}
                        align="center"
                        className="px-3 py-2"
                      />
                      <PmSortableTh
                        label="Aturan Hari"
                        sortKey="hari"
                        activeSort={planSort}
                        onSort={handlePlanSort}
                        className="px-3 py-2"
                      />
                      <PmSortableTh
                        label="PIC / Shift Terakhir"
                        sortKey="pic"
                        activeSort={planSort}
                        onSort={handlePlanSort}
                        className="px-3 py-2"
                      />
                      <th className="text-right font-semibold px-3 py-2">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {filteredPlans.map(({ plan, asset, assetCode, effFreq, picText, shiftText }) => (
                      <tr key={plan.id} className="hover:bg-white/[0.025]">
                        <td className="px-3 py-2 font-mono text-[#E8C670] font-semibold whitespace-nowrap">
                          {plan.plan_code}
                        </td>
                        <td className="px-3 py-2">
                          <p className="font-semibold text-[#F8FAFC]">{plan.mesin}</p>
                          <p className="font-mono text-[10px] text-[#71717A]">{assetCode}</p>
                        </td>
                        <td className="px-3 py-2 text-[#A1A1AA] whitespace-nowrap">{plan.lokasi}</td>
                        <td className="px-3 py-2 text-center whitespace-nowrap">
                          <StatusBadge tone="gold" icon={false} label={effFreq} />
                        </td>
                        <td className="px-3 py-2 text-[#E4E4E7] whitespace-nowrap">
                          {plan.hari_pelaksanaan || 'Bebas'}
                        </td>
                        <td className="px-3 py-2 text-[#CBD5E1]">
                          {picText || shiftText ? (
                            <span>
                              {picText || '—'}
                              {shiftText && (
                                <span className="ml-1.5 text-[10px] text-[#38bdf8] font-mono">
                                  ({shiftText})
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="text-[#52525B]">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {canOperate && (
                              <button
                                type="button"
                                onClick={() =>
                                  openPmChecklistTab({
                                    machineId: asset?.id || plan.asset_id || plan.mesin,
                                    machineName: asset?.asset_name || plan.mesin,
                                    assetCode: asset?.asset_code || plan.plan_code,
                                    lokasi: asset?.lokasi || plan.lokasi,
                                    planId: plan.id,
                                    frekuensi: effFreq,
                                  })
                                }
                                className="px-2.5 py-1 rounded-lg bg-[#141821] border border-white/[0.1] text-[#F3DC99] hover:border-[#D4AF37]/45 text-[11px] font-medium cursor-pointer"
                              >
                                Checklist
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setPlanForm({ ...plan, frekuensi: effFreq as PmFrequency });
                                setPlanDrawerOpen(true);
                              }}
                              title="Edit Plan"
                              className="p-1.5 rounded-lg bg-[#141821] border border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC] cursor-pointer"
                            >
                              <FlaticonIcon name="edit" size="xs" />
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                if (!window.confirm(`Hapus plan PM ${plan.plan_code} (${plan.mesin})?`)) {
                                  return;
                                }
                                await deletePlan.mutateAsync(plan.id);
                              }}
                              title="Hapus Plan"
                              className="p-1.5 rounded-lg bg-rose-500/10 border border-rose-500/25 text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                            >
                              <FlaticonIcon name="trash" size="xs" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* 2. CETAK QR A4 (Search Instan: Nama Mesin atau Kode Aset + Pilih)   */}
      {/* =================================================================== */}
      {subTab === 'qr_a4' && (
        <div className="space-y-3.5">
          <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
                <InstantSearchInput
                  value={qrSearch}
                  onChange={setQrSearch}
                  placeholder="Cari nama mesin atau kode aset (EQP / PM-...)..."
                  className="w-full sm:w-80"
                />
                <select
                  value={qrLokFilter}
                  onChange={(e) => setQrLokFilter(e.target.value)}
                  className="luxury-input px-3 py-1.5 rounded-xl text-xs"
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
                onClick={() => setQrPrintModalOpen(true)}
                disabled={selectedQrPlans.length === 0}
                icon="qrcode"
                iconVariant="sr"
                className="px-4 py-2 text-xs shrink-0"
              >
                {selectedQrCount > 0
                  ? `Cetak QR A4 Terpilih (${selectedQrCount})`
                  : `Cetak QR A4 (${filteredQrItems.length})`}
              </TactileButton>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.07] text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleSelectAllFilteredQr}
                  className="px-2.5 py-1 rounded-lg bg-[#141821] border border-white/[0.1] text-[#E4E4E7] hover:border-[#D4AF37]/40 cursor-pointer"
                >
                  Pilih Semua Hasil ({filteredQrItems.length})
                </button>
                {selectedQrCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedQrPlanIds({})}
                    className="px-2.5 py-1 rounded-lg bg-[#141821] border border-white/[0.1] text-[#FCA5A5] hover:border-rose-500/40 cursor-pointer"
                  >
                    Bersihkan Pilihan ({selectedQrCount})
                  </button>
                )}
              </div>
              <span className="text-[11px] text-[#71717A]">
                Centang mesin yang diinginkan untuk mencetaknya dalam satu lembar QR Jadwal A4
              </span>
            </div>
          </div>

          <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] overflow-hidden shadow-[var(--shadow-luxury-card)]">
            {filteredQrItems.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#71717A]">
                Tidak ada mesin yang cocok dengan kata kunci &ldquo;{qrSearch}&rdquo;.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5 p-3.5 max-h-[60vh] overflow-y-auto lenis-scroller">
                {filteredQrItems.map(({ plan, assetCode, effFreq }) => {
                  const checked = Boolean(selectedQrPlanIds[plan.id]);
                  return (
                    <label
                      key={plan.id}
                      className={`rounded-xl border p-3 flex items-start gap-2.5 cursor-pointer transition-colors ${
                        checked
                          ? 'bg-[#D4AF37]/12 border-[#D4AF37]/45'
                          : 'bg-[#141821] border-white/[0.08] hover:border-white/[0.18]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleQrSelection(plan.id)}
                        className="mt-0.5 w-4 h-4 accent-[#D4AF37] cursor-pointer shrink-0"
                      />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="font-mono text-[11px] font-semibold text-[#E8C670] truncate">
                            {assetCode}
                          </span>
                          <StatusBadge tone="gold" icon={false} label={effFreq} />
                        </div>
                        <p className="text-xs font-semibold text-[#F8FAFC] truncate">
                          {plan.mesin}
                        </p>
                        <p className="text-[11px] text-[#71717A] truncate">
                          {plan.lokasi} · {plan.plan_code} · {plan.hari_pelaksanaan || 'Bebas'}
                        </p>
                      </div>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* 3. TEMPLATE CHECKLIST PM (Full-Width + Modal Tambah Item)            */}
      {/* =================================================================== */}
      {subTab === 'templates' && (
        <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 space-y-3 w-full">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#F8FAFC]">
              Daftar Template Checklist PM ({filteredTemplates.length})
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              <InstantSearchInput
                value={tplSearch}
                onChange={setTplSearch}
                placeholder="Cari mesin kunci / pertanyaan..."
                className="w-full sm:w-64"
              />
              {canOperate && (
                <TactileButton
                  variant="gold"
                  onClick={() => setTplModalOpen(true)}
                  icon="plus"
                  className="px-3.5 py-2 text-xs shrink-0"
                >
                  Tambah Item Checklist
                </TactileButton>
              )}
            </div>
          </div>
          <div className="max-h-[65vh] overflow-y-auto space-y-2 lenis-scroller">
            {filteredTemplates.length === 0 ? (
              <p className="text-xs text-[#71717A] py-6 text-center">
                Belum ada item template checklist.
              </p>
            ) : (
              filteredTemplates.map((t) => (
                <div
                  key={t.id}
                  className="bg-[#141821] rounded-xl border border-white/[0.08] px-3.5 py-2.5 flex items-start justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-mono text-[11px] font-semibold text-[#E8C670]">
                      {t.mesin_kunci} · {t.kode}
                    </span>
                    <p className="text-[#F8FAFC] mt-0.5">{t.pertanyaan}</p>
                  </div>
                  <span className="px-2 py-0.5 rounded-md bg-[#0B0D12] border border-white/[0.08] text-[10px] text-[#A1A1AA] shrink-0">
                    {t.tipe}
                    {t.satuan ? ` (${t.satuan})` : ''}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Modal Tambah Item Checklist PM */}
      <DraggableModal
        open={tplModalOpen}
        onClose={() => setTplModalOpen(false)}
        title="Tambah Item Checklist PM"
        subtitle={`Total ${templates.length} item template terdaftar`}
        icon="clipboard-list-check"
        size="md"
        footer={
          <>
            <TactileButton
              variant="secondary"
              onClick={() => setTplModalOpen(false)}
              className="px-4 py-2 text-xs"
            >
              Batal
            </TactileButton>
            <TactileButton
              variant="gold"
              disabled={saveTemplate.isPending}
              onClick={async () => {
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
                setTplModalOpen(false);
              }}
              icon="disk"
              iconVariant="sr"
              className="px-4 py-2 text-xs"
            >
              {saveTemplate.isPending ? 'Menyimpan...' : 'Simpan Item Checklist'}
            </TactileButton>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
              Mesin Kunci *
            </label>
            <input
              required
              type="text"
              value={tplMesinKunci}
              onChange={(e) => setTplMesinKunci(e.target.value)}
              placeholder="Contoh: PM-011 atau CHILLER"
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </div>
          <div>
            <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
              Pertanyaan Pengecekan Checksheet *
            </label>
            <input
              required
              type="text"
              value={tplPertanyaan}
              onChange={(e) => setTplPertanyaan(e.target.value)}
              placeholder="Pertanyaan pengecekan checksheet..."
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">Tipe Input</label>
              <select
                value={tplTipe}
                onChange={(e) => setTplTipe(e.target.value as 'ok_ng' | 'angka' | 'teks')}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              >
                <option value="ok_ng">OK / NG</option>
                <option value="angka">Angka Ukur</option>
                <option value="teks">Teks</option>
              </select>
            </div>
            <div>
              <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
                Satuan (Opsional)
              </label>
              <input
                type="text"
                value={tplSatuan}
                onChange={(e) => setTplSatuan(e.target.value)}
                placeholder="°C / Bar / A"
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              />
            </div>
          </div>
        </div>
      </DraggableModal>

      {/* Modal Tambah / Edit Plan PM */}
      <DraggableModal
        open={planDrawerOpen}
        onClose={() => setPlanDrawerOpen(false)}
        title={planForm.id ? 'Edit Rencana PM' : 'Tambah Rencana Preventive Maintenance'}
        icon="calendar-check"
        size="md"
        footerLeft={
          planForm.id ? (
            <TactileButton
              variant="danger"
              disabled={deletePlan.isPending}
              onClick={async () => {
                if (!window.confirm(`Hapus plan PM ${planForm.plan_code || ''} (${planForm.mesin || ''})?`)) {
                  return;
                }
                await deletePlan.mutateAsync(planForm.id!);
                setPlanDrawerOpen(false);
              }}
              icon="trash"
              className="px-3.5 py-2 text-xs"
            >
              Hapus
            </TactileButton>
          ) : undefined
        }
        footer={
          <>
            <TactileButton
              variant="secondary"
              onClick={() => setPlanDrawerOpen(false)}
              className="px-4 py-2 text-xs"
            >
              Batal
            </TactileButton>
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
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
              Pilih dari Master Aset (Opsional — Sinkron Otomatis)
            </label>
            <select
              value={planForm.asset_id || ''}
              onChange={(e) => {
                const a = assets.find((x) => x.id === e.target.value);
                if (a) {
                  setPlanForm((s) => ({
                    ...s,
                    asset_id: a.id,
                    mesin: a.asset_name,
                    lokasi: a.lokasi,
                  }));
                } else {
                  setPlanForm((s) => ({ ...s, asset_id: null }));
                }
              }}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            >
              <option value="">-- Pilih Aset Master --</option>
              {assets
                .filter((a) => a.status !== 'Disposed')
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.asset_code} · {a.asset_name} ({a.lokasi})
                  </option>
                ))}
            </select>
          </div>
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
              placeholder="Nama Mesin"
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">Frekuensi</label>
              <select
                value={planForm.frekuensi}
                onChange={(e) =>
                  setPlanForm((s) => ({ ...s, frekuensi: e.target.value as PmFrequency }))
                }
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
              <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">
                Hari Pelaksanaan
              </label>
              <select
                value={planForm.hari_pelaksanaan || 'Bebas'}
                onChange={(e) => setPlanForm((s) => ({ ...s, hari_pelaksanaan: e.target.value }))}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              >
                {HARI_OPTIONS.map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="text-[11px] font-semibold text-[#A1A1AA] block mb-1">Catatan</label>
            <input
              type="text"
              value={planForm.catatan || ''}
              onChange={(e) => setPlanForm((s) => ({ ...s, catatan: e.target.value }))}
              placeholder="Catatan tambahan (opsional)"
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </div>
        </div>
      </DraggableModal>

      {/* Modal Cetak QR A4 */}
      <PmScheduleQrPrintModal
        open={qrPrintModalOpen}
        onClose={() => setQrPrintModalOpen(false)}
        periodeLabel={formatMonthYearId(currentPeriod)}
        lokasiFilter={selectedQrCount > 0 ? `Pilihan (${selectedQrCount} Mesin)` : qrLokFilter}
        plans={selectedQrPlans}
      />
    </div>
  );
};
