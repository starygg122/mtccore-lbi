import React, { useMemo, useState } from 'react';
import { isAdminOrSuper } from '../../lib/rbac';
import { useTabStore } from '../../stores/useTabStore';
import { useShiftSessionStore } from '../../store/useShiftSessionStore';
import {
  useMasterAssetsWithSpecs,
  type MasterAssetFull,
} from '../../hooks/useMasterDatabaseQueries';
import {
  normalizePmFrequencyLabel,
  useBatchCopyPmChecklistTemplates,
  usePmChecklistTemplates,
  usePmPlans,
  type PmChecklistTemplate,
  type PmFrequency,
  type PmPlanRecord,
} from '../../hooks/useMaintenanceQueries';
import {
  PM_INPUT_TYPE_LABELS,
  STANDARD_PM_FREQUENCIES,
  buildCanonicalMesinKunci,
  doesTemplateMatchMachine,
} from '../../utils/pmChecklistMatching';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import {
  SearchableSelect,
  type SearchableSelectOption,
} from '../../components/ui/SearchableSelect';
import { InstantSearchInput } from '../../components/ui/InstantSearchInput';

export type PmCopyDirection = 'pull' | 'push';

export interface PmCopyMachineRef {
  assetId?: string | null;
  planId?: string | null;
  machineName?: string | null;
  lokasi?: string | null;
  mesinKunci?: string | null;
  frekuensi?: PmFrequency | string | null;
}

export interface PmCopyChecklistModalProps {
  open: boolean;
  onClose: () => void;
  /**
   * 'pull' = Tarik dari Mesin Lain -> ke 1 mesin tujuan yang sedang dibuka
   * 'push' = Salin dari 1 mesin sumber -> ke 1 atau banyak mesin tujuan sekaligus (Batch)
   */
  direction: PmCopyDirection;
  /** Digunakan saat direction === 'pull' (mesin tujuan terkunci) */
  initialTarget?: PmCopyMachineRef | null;
  /** Digunakan saat direction === 'push' (mesin sumber awal) */
  initialSource?: PmCopyMachineRef | null;
  /** Opsional: data yang sudah dimuat caller agar 0 delay (fallback ke React Query cache) */
  assetsProp?: MasterAssetFull[];
  plansProp?: PmPlanRecord[];
  templatesProp?: PmChecklistTemplate[];
  onCopied?: (summary: {
    sourceItemsCount: number;
    targetMachinesCount: number;
    enabledTargetsCount: number;
  }) => void;
}

interface UnifiedMachineEntry {
  key: string;
  assetId: string | null;
  planId: string | null;
  machineName: string;
  assetCode: string;
  lokasi: string;
  areaLabel: string;
  category: string;
  mesinKunci: string;
  pmItemsEnabled: boolean;
  templates: PmChecklistTemplate[];
  totalItems: number;
  countByFreq: Record<string, number>;
}

export const PmCopyChecklistModal: React.FC<PmCopyChecklistModalProps> = ({
  open,
  onClose,
  direction,
  initialTarget = null,
  initialSource = null,
  assetsProp,
  plansProp,
  templatesProp,
  onCopied,
}) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const showRealtimeToast = useShiftSessionStore((s) => s.showRealtimeToast);
  const isAdminLevel = isAdminOrSuper(currentUser?.role);

  // Gunakan cache React Query bila caller tidak mengirim props
  const { data: fetchedAssets = [] } = useMasterAssetsWithSpecs();
  const { data: fetchedPlans = [] } = usePmPlans();
  const { data: fetchedTemplates = [] } = usePmChecklistTemplates();
  const batchCopy = useBatchCopyPmChecklistTemplates();

  const assets = assetsProp ?? fetchedAssets;
  const plans = plansProp ?? fetchedPlans;
  const templates = templatesProp ?? fetchedTemplates;

  // Bangun katalog mesin terpadu (Master Aset + Plan non-aset + template legacy)
  const machineCatalogue = useMemo<UnifiedMachineEntry[]>(() => {
    const activeAssets = assets.filter((a) => a.status !== 'Disposed');
    const result: UnifiedMachineEntry[] = [];
    const matchedTemplateIds = new Set<string>();
    const coveredKeys = new Set<string>();

    const buildFreqCounts = (list: PmChecklistTemplate[]) => {
      const map: Record<string, number> = {};
      for (const t of list) {
        const nf = normalizePmFrequencyLabel(t.frekuensi);
        map[nf] = (map[nf] || 0) + 1;
      }
      return map;
    };

    for (const a of activeAssets) {
      const canonicalKey = buildCanonicalMesinKunci(a.lokasi, a.asset_name);
      coveredKeys.add(canonicalKey);
      const matchingTpls = templates
        .filter(
          (t) =>
            t.is_active &&
            doesTemplateMatchMachine(t, {
              assetId: a.id,
              assetCode: a.asset_code,
              machineName: a.asset_name,
              lokasi: a.lokasi,
              mesinKunci: canonicalKey,
            })
        )
        .sort((x, y) => x.urutan - y.urutan || x.kode.localeCompare(y.kode, 'id'));

      for (const t of matchingTpls) matchedTemplateIds.add(t.id);

      const linkedPlan = plans.find(
        (p) =>
          p.is_active &&
          (p.asset_id === a.id ||
            (p.lokasi.trim().toLowerCase() === a.lokasi.trim().toLowerCase() &&
              p.mesin.trim().toLowerCase() === a.asset_name.trim().toLowerCase()))
      );

      const roomPart =
        a.master_rooms?.room_name ||
        (a.room_code && a.room_code !== 'RM00' ? a.room_code : '') ||
        a.area_proses ||
        a.area_zone ||
        '';

      result.push({
        key: `asset:${a.id}`,
        assetId: a.id,
        planId: linkedPlan?.id || null,
        machineName: a.asset_name,
        assetCode: a.asset_code,
        lokasi: a.lokasi,
        areaLabel: [a.lokasi, roomPart, a.category].filter(Boolean).join(' · '),
        category: a.category || '',
        mesinKunci: canonicalKey,
        pmItemsEnabled: Boolean(a.pm_items_enabled),
        templates: matchingTpls,
        totalItems: matchingTpls.length,
        countByFreq: buildFreqCounts(matchingTpls),
      });
    }

    // Sertakan plan PM aktif yang belum tertaut ke master_assets
    for (const p of plans) {
      if (!p.is_active) continue;
      if (p.asset_id && activeAssets.some((a) => a.id === p.asset_id)) continue;
      const canonicalKey = buildCanonicalMesinKunci(p.lokasi, p.mesin);
      if (coveredKeys.has(canonicalKey)) continue;
      coveredKeys.add(canonicalKey);

      const matchingTpls = templates
        .filter(
          (t) =>
            t.is_active &&
            doesTemplateMatchMachine(t, {
              assetId: null,
              assetCode: p.plan_code,
              machineName: p.mesin,
              lokasi: p.lokasi,
              mesinKunci: canonicalKey,
            })
        )
        .sort((x, y) => x.urutan - y.urutan || x.kode.localeCompare(y.kode, 'id'));

      for (const t of matchingTpls) matchedTemplateIds.add(t.id);

      result.push({
        key: `plan:${p.id}`,
        assetId: null,
        planId: p.id,
        machineName: p.mesin,
        assetCode: p.plan_code,
        lokasi: p.lokasi,
        areaLabel: [p.lokasi, p.plan_code].filter(Boolean).join(' · '),
        category: '',
        mesinKunci: canonicalKey,
        pmItemsEnabled: Boolean(p.pm_items_enabled),
        templates: matchingTpls,
        totalItems: matchingTpls.length,
        countByFreq: buildFreqCounts(matchingTpls),
      });
    }

    // Sertakan grup legacy orphan yang masih punya template
    const orphanMap = new Map<string, PmChecklistTemplate[]>();
    for (const t of templates) {
      if (!t.is_active || matchedTemplateIds.has(t.id)) continue;
      const k = t.mesin_kunci.trim().toLowerCase();
      if (!k || coveredKeys.has(k)) continue;
      const arr = orphanMap.get(k) || [];
      arr.push(t);
      orphanMap.set(k, arr);
    }

    for (const [k, list] of orphanMap.entries()) {
      const sorted = [...list].sort(
        (x, y) => x.urutan - y.urutan || x.kode.localeCompare(y.kode, 'id')
      );
      const parts = k.split('|');
      const lok = parts.length > 1 ? parts[0].toUpperCase() : 'Custom';
      const name = parts.length > 1 ? parts.slice(1).join('|') : k;
      result.push({
        key: `kunci:${k}`,
        assetId: null,
        planId: null,
        machineName: name,
        assetCode: 'CUSTOM',
        lokasi: lok,
        areaLabel: `${lok} · Template Legacy`,
        category: '',
        mesinKunci: k,
        pmItemsEnabled: false,
        templates: sorted,
        totalItems: sorted.length,
        countByFreq: buildFreqCounts(sorted),
      });
    }

    return result.sort((a, b) => a.machineName.localeCompare(b.machineName, 'id'));
  }, [assets, plans, templates]);

  const resolveRefToKey = useMemo(() => {
    return (ref: PmCopyMachineRef | null): string => {
      if (!ref) return '';
      if (ref.assetId) {
        const byAsset = machineCatalogue.find((m) => m.assetId === ref.assetId);
        if (byAsset) return byAsset.key;
      }
      if (ref.planId) {
        const byPlan = machineCatalogue.find((m) => m.planId === ref.planId);
        if (byPlan) return byPlan.key;
      }
      if (ref.mesinKunci) {
        const low = ref.mesinKunci.trim().toLowerCase();
        const byKunci = machineCatalogue.find((m) => m.mesinKunci === low);
        if (byKunci) return byKunci.key;
      }
      if (ref.machineName) {
        const lowName = ref.machineName.trim().toLowerCase();
        const lowLok = (ref.lokasi || '').trim().toLowerCase();
        const exact = machineCatalogue.find(
          (m) =>
            m.machineName.trim().toLowerCase() === lowName &&
            (!lowLok || m.lokasi.trim().toLowerCase() === lowLok)
        );
        if (exact) return exact.key;
      }
      return '';
    };
  }, [machineCatalogue]);

  const defaultTargetKey = useMemo(
    () => (direction === 'pull' ? resolveRefToKey(initialTarget) : ''),
    [direction, initialTarget, resolveRefToKey]
  );

  const defaultSourceKey = useMemo(() => {
    if (direction === 'push') {
      const resolved = resolveRefToKey(initialSource);
      if (resolved) return resolved;
      return machineCatalogue.find((m) => m.totalItems > 0)?.key || '';
    }
    return '';
  }, [direction, initialSource, resolveRefToKey, machineCatalogue]);

  const [sourceKeyOverride, setSourceKeyOverride] = useState<string | null>(null);
  const [targetKeys, setTargetKeys] = useState<string[]>([]);
  const [targetSearchQuery, setTargetSearchQuery] = useState('');
  const [sourceFreqFilter, setSourceFreqFilter] = useState<'ALL' | PmFrequency>('ALL');
  const [targetFreqMode, setTargetFreqMode] = useState<'SAME' | PmFrequency>('SAME');
  const [excludedItemIds, setExcludedItemIds] = useState<Record<string, boolean>>({});
  const [copyMode, setCopyMode] = useState<'merge' | 'replace'>('merge');
  const [enablePmItemsOnTargets, setEnablePmItemsOnTargets] = useState<boolean>(false);

  const activeSourceKey = sourceKeyOverride ?? defaultSourceKey;
  const activeSourceMachine = useMemo(
    () => machineCatalogue.find((m) => m.key === activeSourceKey) || null,
    [machineCatalogue, activeSourceKey]
  );

  const lockedTargetMachine = useMemo(
    () => (direction === 'pull' ? machineCatalogue.find((m) => m.key === defaultTargetKey) || null : null),
    [direction, machineCatalogue, defaultTargetKey]
  );

  const selectedTargetMachines = useMemo<UnifiedMachineEntry[]>(() => {
    if (direction === 'pull') {
      if (lockedTargetMachine) return [lockedTargetMachine];
      // Fallback ad-hoc jika mesin tujuan belum masuk katalog
      if (initialTarget?.machineName) {
        const kunci =
          initialTarget.mesinKunci ||
          buildCanonicalMesinKunci(initialTarget.lokasi, initialTarget.machineName);
        return [
          {
            key: `adhoc:${kunci}`,
            assetId: initialTarget.assetId || null,
            planId: initialTarget.planId || null,
            machineName: initialTarget.machineName,
            assetCode: 'TARGET',
            lokasi: initialTarget.lokasi || 'Mesin LBI 1',
            areaLabel: initialTarget.lokasi || 'Mesin LBI 1',
            category: '',
            mesinKunci: kunci,
            pmItemsEnabled: false,
            templates: [],
            totalItems: 0,
            countByFreq: {},
          },
        ];
      }
      return [];
    }

    const byKey = new Map(machineCatalogue.map((m) => [m.key, m]));
    return targetKeys
      .filter((k) => k !== activeSourceKey)
      .map((k) => byKey.get(k))
      .filter((m): m is UnifiedMachineEntry => Boolean(m));
  }, [direction, lockedTargetMachine, initialTarget, machineCatalogue, targetKeys, activeSourceKey]);

  // Frekuensi yang tersedia di mesin sumber terpilih
  const availableSourceFreqs = useMemo(() => {
    if (!activeSourceMachine) return [] as PmFrequency[];
    return STANDARD_PM_FREQUENCIES.filter((f) => (activeSourceMachine.countByFreq[f] || 0) > 0);
  }, [activeSourceMachine]);

  const effectiveSourceFreq: 'ALL' | PmFrequency = useMemo(() => {
    if (sourceFreqFilter === 'ALL') return 'ALL';
    if (availableSourceFreqs.includes(sourceFreqFilter)) return sourceFreqFilter;
    return 'ALL';
  }, [sourceFreqFilter, availableSourceFreqs]);

  // Item preview dari mesin sumber sesuai filter frekuensi
  const previewItems = useMemo<PmChecklistTemplate[]>(() => {
    if (!activeSourceMachine) return [];
    const list =
      effectiveSourceFreq === 'ALL'
        ? activeSourceMachine.templates
        : activeSourceMachine.templates.filter(
            (t) => normalizePmFrequencyLabel(t.frekuensi) === effectiveSourceFreq
          );
    return [...list].sort(
      (a, b) =>
        normalizePmFrequencyLabel(a.frekuensi).localeCompare(
          normalizePmFrequencyLabel(b.frekuensi),
          'id'
        ) ||
        a.urutan - b.urutan ||
        a.kode.localeCompare(b.kode, 'id')
    );
  }, [activeSourceMachine, effectiveSourceFreq]);

  const selectedItems = useMemo(
    () => previewItems.filter((it) => !excludedItemIds[it.id]),
    [previewItems, excludedItemIds]
  );

  // Opsi SearchableSelect untuk Mesin Sumber (badge hijau >0 item, netral & disabled untuk 0 item)
  const sourceSelectOptions = useMemo<SearchableSelectOption[]>(() => {
    const sorted = [...machineCatalogue].sort((a, b) => {
      if ((a.totalItems > 0) !== (b.totalItems > 0)) return a.totalItems > 0 ? -1 : 1;
      return b.totalItems - a.totalItems || a.machineName.localeCompare(b.machineName, 'id');
    });

    return sorted.map((m) => {
      const isSameAsLockedTarget =
        direction === 'pull' && lockedTargetMachine && m.key === lockedTargetMachine.key;
      const noItems = m.totalItems === 0;
      return {
        value: m.key,
        label: m.machineName,
        subLabel: `${m.areaLabel}${m.assetCode && !m.areaLabel.includes(m.assetCode) ? ` · ${m.assetCode}` : ''}`,
        badge: {
          text: `${m.totalItems} item`,
          variant: m.totalItems > 0 ? 'success' : 'neutral',
        },
        group: m.totalItems > 0 ? 'Memiliki Item PM' : 'Belum Ada Item PM (0 item)',
        searchKeywords: `${m.machineName} ${m.assetCode} ${m.lokasi} ${m.areaLabel} ${m.category}`,
        disabled: noItems || Boolean(isSameAsLockedTarget),
      };
    });
  }, [machineCatalogue, direction, lockedTargetMachine]);

  // Opsi SearchableSelect untuk Tambah Mesin Tujuan (mode push / batch)
  const targetSelectOptions = useMemo<SearchableSelectOption[]>(() => {
    const pickedSet = new Set(targetKeys);
    return machineCatalogue
      .filter((m) => m.key !== activeSourceKey)
      .map((m) => ({
        value: m.key,
        label: m.machineName,
        subLabel: `${m.areaLabel}${m.assetCode && !m.areaLabel.includes(m.assetCode) ? ` · ${m.assetCode}` : ''}`,
        badge: {
          text: pickedSet.has(m.key) ? `Dipilih · ${m.totalItems} item` : `${m.totalItems} item`,
          variant: pickedSet.has(m.key)
            ? 'warning'
            : m.totalItems > 0
              ? 'success'
              : 'neutral',
        },
        group: m.lokasi,
        searchKeywords: `${m.machineName} ${m.assetCode} ${m.lokasi} ${m.areaLabel} ${m.category}`,
        disabled: pickedSet.has(m.key),
      }));
  }, [machineCatalogue, targetKeys, activeSourceKey]);

  // Quick filter untuk pilih cepat mesin kembar di batch copy
  const quickMatchTargetCandidates = useMemo(() => {
    if (direction !== 'push') return [] as UnifiedMachineEntry[];
    const q = targetSearchQuery.trim().toLowerCase();
    if (!q) return [];
    const pickedSet = new Set(targetKeys);
    return machineCatalogue
      .filter((m) => {
        if (m.key === activeSourceKey || pickedSet.has(m.key)) return false;
        return (
          m.machineName.toLowerCase().includes(q) ||
          m.assetCode.toLowerCase().includes(q) ||
          m.lokasi.toLowerCase().includes(q) ||
          m.areaLabel.toLowerCase().includes(q) ||
          m.category.toLowerCase().includes(q)
        );
      })
      .slice(0, 30);
  }, [direction, targetSearchQuery, targetKeys, machineCatalogue, activeSourceKey]);

  const targetsWithExistingItems = useMemo(
    () => selectedTargetMachines.filter((m) => m.totalItems > 0),
    [selectedTargetMachines]
  );

  const handleToggleItemSelection = (id: string) => {
    setExcludedItemIds((prev) => {
      const next = { ...prev };
      if (next[id]) delete next[id];
      else next[id] = true;
      return next;
    });
  };

  const handleSelectAllItems = () => {
    setExcludedItemIds({});
  };

  const handleDeselectAllItems = () => {
    const map: Record<string, boolean> = {};
    for (const it of previewItems) map[it.id] = true;
    setExcludedItemIds(map);
  };

  const handleAddTargetKey = (key: string) => {
    if (!key || key === activeSourceKey) return;
    setTargetKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
  };

  const handleRemoveTargetKey = (key: string) => {
    setTargetKeys((prev) => prev.filter((k) => k !== key));
  };

  const handleAddAllQuickMatches = () => {
    if (quickMatchTargetCandidates.length === 0) return;
    setTargetKeys((prev) => {
      const set = new Set(prev);
      for (const cand of quickMatchTargetCandidates) set.add(cand.key);
      return Array.from(set);
    });
    setTargetSearchQuery('');
  };

  const handleExecuteCopy = async () => {
    if (!isAdminLevel) return;
    if (!activeSourceMachine) {
      showRealtimeToast('Pilih mesin sumber terlebih dahulu.', 'warning', 3200);
      return;
    }
    if (selectedItems.length === 0) {
      showRealtimeToast('Pilih minimal 1 item checklist PM untuk disalin.', 'warning', 3200);
      return;
    }
    if (selectedTargetMachines.length === 0) {
      showRealtimeToast('Pilih minimal 1 mesin tujuan.', 'warning', 3200);
      return;
    }

    try {
      const res = await batchCopy.mutateAsync({
        source_asset_id: activeSourceMachine.assetId,
        source_mesin_kunci: activeSourceMachine.mesinKunci,
        source_frekuensi: effectiveSourceFreq,
        source_item_ids: selectedItems.map((it) => it.id),
        target_frekuensi: targetFreqMode,
        mode: copyMode,
        enable_pm_items_on_targets: enablePmItemsOnTargets,
        targets: selectedTargetMachines.map((m) => ({
          asset_id: m.assetId,
          mesin_kunci: m.mesinKunci,
          plan_id: m.planId,
        })),
      });

      const msg =
        res.target_machines_count === 1
          ? `Berhasil menyalin ${res.source_items_count} item PM ke ${selectedTargetMachines[0]?.machineName || '1 mesin'}${
              res.enabled_targets_count > 0 ? ' & mengaktifkan Item PM' : ''
            }`
          : `Berhasil menyalin ${res.source_items_count} item PM ke ${res.target_machines_count} mesin${
              res.enabled_targets_count > 0 ? ` (${res.enabled_targets_count} mesin diaktifkan ON)` : ''
            }`;

      showRealtimeToast(msg, 'info', 4200);
      onCopied?.({
        sourceItemsCount: res.source_items_count,
        targetMachinesCount: res.target_machines_count,
        enabledTargetsCount: res.enabled_targets_count,
      });
      onClose();
    } catch (err: unknown) {
      showRealtimeToast(
        err instanceof Error ? err.message : 'Gagal menyalin daftar item PM.',
        'danger',
        4500
      );
    }
  };

  if (!open || !isAdminLevel) return null;

  const canSubmit =
    Boolean(activeSourceMachine) &&
    selectedItems.length > 0 &&
    selectedTargetMachines.length > 0 &&
    !batchCopy.isPending;

  const modalTitle =
    direction === 'pull'
      ? `Salin Daftar Item PM dari Mesin Lain`
      : `Salin Daftar Item PM ke Mesin Lain (Batch)`;

  return (
    <DraggableModal
      open={open}
      onClose={onClose}
      title={modalTitle}
      icon="copy"
      size="xl"
      footerLeft={
        <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
          {selectedItems.length} item × {selectedTargetMachines.length} mesin tujuan ={' '}
          <strong className="text-[#0f172a] dark:text-[#f8fafc]">
            {selectedItems.length * selectedTargetMachines.length} item baru
          </strong>
        </span>
      }
      footer={
        <>
          <TactileButton
            variant="secondary"
            onClick={onClose}
            disabled={batchCopy.isPending}
            className="px-4 py-2 text-xs"
          >
            Batal
          </TactileButton>
          <TactileButton
            variant={copyMode === 'replace' ? 'gold' : 'emerald'}
            disabled={!canSubmit}
            onClick={() => void handleExecuteCopy()}
            icon="copy"
            iconVariant="sr"
            className="px-4 py-2 text-xs font-semibold"
          >
            {batchCopy.isPending
              ? 'Menyalin Item PM...'
              : selectedTargetMachines.length > 1
                ? `Salin ${selectedItems.length} Item ke ${selectedTargetMachines.length} Mesin`
                : `Salin ${selectedItems.length} Item PM`}
          </TactileButton>
        </>
      }
    >
      <div className="space-y-4 text-xs">
        {/* =================================================================== */}
        {/* 1. RINGKASAN TARGET (PULL) / PILIH SUMBER & MULTI-TARGET (PUSH)     */}
        {/* =================================================================== */}
        {direction === 'pull' && selectedTargetMachines[0] && (
          <div className="rounded-xl border border-amber-400/50 dark:border-[#f59e0b]/40 bg-amber-50/70 dark:bg-[#f59e0b]/10 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[10.5px] font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-300">
                Mesin Tujuan (Sedang Dibuka)
              </p>
              <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">
                {selectedTargetMachines[0].machineName}{' '}
                <span className="font-mono text-[11px] font-normal text-[#475569] dark:text-slate-400">
                  ({selectedTargetMachines[0].assetCode})
                </span>
              </p>
              <p className="text-[11px] text-[#475569] dark:text-slate-400 truncate">
                {selectedTargetMachines[0].areaLabel}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <span
                className={`px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold border ${
                  selectedTargetMachines[0].totalItems > 0
                    ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/35 text-emerald-700 dark:text-emerald-300'
                    : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                }`}
              >
                Saat ini: {selectedTargetMachines[0].totalItems} item
              </span>
              <span
                className={`px-2 py-0.5 rounded-md text-[10.5px] font-mono font-bold border ${
                  selectedTargetMachines[0].pmItemsEnabled
                    ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/35 text-emerald-700 dark:text-emerald-300'
                    : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                }`}
              >
                Item PM: {selectedTargetMachines[0].pmItemsEnabled ? 'ON' : 'OFF'}
              </span>
            </div>
          </div>
        )}

        {/* Pemilihan Mesin Sumber (SearchableSelect Global dengan subLabel & badge) */}
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-300">
              1. Pilih Mesin Sumber (Yang Sudah Memiliki Item PM){' '}
              <span className="text-red-600 dark:text-red-400">*</span>
            </label>
            <span className="text-[10.5px] text-slate-500 dark:text-slate-400">
              Mesin dengan <strong className="font-mono">0 item</strong> tidak dapat dipilih sebagai sumber
            </span>
          </div>
          <SearchableSelect
            value={activeSourceKey}
            onChange={(val) => {
              setSourceKeyOverride(val);
              setSourceFreqFilter('ALL');
              setExcludedItemIds({});
              setTargetKeys((prev) => prev.filter((k) => k !== val));
            }}
            options={sourceSelectOptions}
            placeholder="-- Cari & pilih mesin sumber --"
            searchPlaceholder="Ketik nama mesin, kode aset, atau area LBI 1 / LBI 2..."
            emptyText="Mesin sumber tidak ditemukan"
            className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
          />
        </div>

        {/* Pemilihan Multi-Mesin Tujuan Khusus Mode Batch Push */}
        {direction === 'push' && (
          <div className="space-y-2.5 rounded-xl border border-slate-200 dark:border-slate-700/70 bg-slate-50/70 dark:bg-[#0b1220]/60 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-[11px] font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                2. Pilih Mesin Tujuan (Bisa Pilih Banyak Mesin Kembar Sekaligus){' '}
                <span className="text-red-600 dark:text-red-400">*</span>
              </label>
              {selectedTargetMachines.length > 0 && (
                <button
                  type="button"
                  onClick={() => setTargetKeys([])}
                  className="text-[11px] font-semibold text-rose-700 dark:text-rose-300 hover:underline cursor-pointer"
                >
                  Hapus Semua Pilihan ({selectedTargetMachines.length})
                </button>
              )}
            </div>

            {/* Dropdown SearchableSelect Global untuk tambah satu per satu */}
            <SearchableSelect
              value=""
              onChange={(val) => handleAddTargetKey(val)}
              options={targetSelectOptions}
              placeholder="-- Cari & tambah mesin tujuan via dropdown --"
              searchPlaceholder="Ketik nama mesin, kode aset, atau LBI 1 / LBI 2..."
              emptyText="Semua mesin sudah dipilih atau tidak ditemukan"
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />

            {/* Pencarian cepat untuk pilih batch mesin kembar sekaligus */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <InstantSearchInput
                  value={targetSearchQuery}
                  onChange={setTargetSearchQuery}
                  placeholder="Pilih massal cepat: ketik kata kembar (mis. AC, Pompa, Chiller)..."
                  className="flex-1 min-w-[220px]"
                />
                {quickMatchTargetCandidates.length > 0 && (
                  <TactileButton
                    variant="obsidian"
                    onClick={handleAddAllQuickMatches}
                    icon="plus"
                    className="px-3 py-1.5 text-[11px] shrink-0"
                  >
                    Pilih Semua Hasil ({quickMatchTargetCandidates.length})
                  </TactileButton>
                )}
              </div>

              {quickMatchTargetCandidates.length > 0 && (
                <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto pt-1">
                  {quickMatchTargetCandidates.map((cand) => (
                    <button
                      key={cand.key}
                      type="button"
                      onClick={() => handleAddTargetKey(cand.key)}
                      className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/70 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 text-[11px] text-[#0f172a] dark:text-[#f8fafc] cursor-pointer transition-colors"
                    >
                      <FlaticonIcon name="plus" size="xs" className="text-amber-700 dark:text-amber-300" />
                      <span className="font-medium">{cand.machineName}</span>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400">
                        ({cand.lokasi} · {cand.totalItems} item)
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Daftar Mesin Tujuan Terpilih */}
            {selectedTargetMachines.length === 0 ? (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 italic">
                Belum ada mesin tujuan yang dipilih. Gunakan dropdown di atas atau ketik nama mesin kembar untuk menambahkan beberapa mesin sekaligus.
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5 pt-1 max-h-32 overflow-y-auto">
                {selectedTargetMachines.map((m) => (
                  <span
                    key={m.key}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white dark:bg-[#152033] border border-amber-400/60 dark:border-[#f59e0b]/40 text-[11px] text-[#0f172a] dark:text-[#f8fafc]"
                  >
                    <span className="font-semibold">{m.machineName}</span>
                    <span className="text-[10px] text-slate-500 dark:text-slate-400">{m.lokasi}</span>
                    <span
                      className={`px-1.5 py-0.2 rounded text-[9.5px] font-mono font-semibold ${
                        m.totalItems > 0
                          ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {m.totalItems} item
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRemoveTargetKey(m.key)}
                      aria-label={`Hapus ${m.machineName}`}
                      className="text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer ml-0.5"
                    >
                      <FlaticonIcon name="cross-small" size="xs" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {/* =================================================================== */}
        {/* 2. FILTER FREKUENSI & PREVIEW DAFTAR ITEM PM (CHECKBOX SELEKTIF)    */}
        {/* =================================================================== */}
        {activeSourceMachine && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-700/70 bg-white dark:bg-[#152033] overflow-hidden">
            <div className="px-3.5 py-2.5 bg-slate-100 dark:bg-[#1e293b] border-b border-slate-200 dark:border-slate-700/70 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                    Preview Item PM dari {activeSourceMachine.machineName}
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10.5px] font-mono font-semibold bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35 tabular-nums">
                    {selectedItems.length}/{previewItems.length} item dipilih
                  </span>
                </div>

                <div className="flex items-center gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={handleSelectAllItems}
                    className="font-semibold text-amber-800 dark:text-amber-300 hover:underline cursor-pointer"
                  >
                    Pilih Semua
                  </button>
                  <span className="text-slate-300 dark:text-slate-600">|</span>
                  <button
                    type="button"
                    onClick={handleDeselectAllItems}
                    className="font-medium text-slate-600 dark:text-slate-400 hover:underline cursor-pointer"
                  >
                    Batal Semua
                  </button>
                </div>
              </div>

              {/* Filter Frekuensi Sumber + Opsi Target Frekuensi */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setSourceFreqFilter('ALL');
                      setExcludedItemIds({});
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer transition-colors ${
                      effectiveSourceFreq === 'ALL'
                        ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/45 text-amber-800 dark:text-amber-300'
                        : 'bg-white dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/70 text-[#475569] dark:text-slate-400'
                    }`}
                  >
                    Semua Frekuensi ({activeSourceMachine.totalItems})
                  </button>
                  {availableSourceFreqs.map((f) => {
                    const active = effectiveSourceFreq === f;
                    return (
                      <button
                        key={f}
                        type="button"
                        onClick={() => {
                          setSourceFreqFilter(f);
                          setExcludedItemIds({});
                        }}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer transition-colors ${
                          active
                            ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/45 text-amber-800 dark:text-amber-300'
                            : 'bg-white dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/70 text-[#475569] dark:text-slate-400'
                        }`}
                      >
                        {f} ({activeSourceMachine.countByFreq[f] || 0})
                      </button>
                    );
                  })}
                </div>

                {direction === 'pull' && initialTarget?.frekuensi && (
                  <div className="flex items-center gap-1.5 text-[11px]">
                    <span className="text-slate-500 dark:text-slate-400">Tujuan Frek:</span>
                    <button
                      type="button"
                      onClick={() =>
                        setTargetFreqMode((prev) =>
                          prev === 'SAME'
                            ? normalizePmFrequencyLabel(initialTarget.frekuensi)
                            : 'SAME'
                        )
                      }
                      className="px-2 py-0.5 rounded-md bg-white dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-medium cursor-pointer"
                    >
                      {targetFreqMode === 'SAME'
                        ? 'Ikuti Frekuensi Sumber'
                        : `Paksa ke ${targetFreqMode}`}
                    </button>
                  </div>
                )}
              </div>
            </div>

            {previewItems.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                Tidak ada item checklist pada filter frekuensi ini.
              </div>
            ) : (
              <div className="max-h-56 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-700/60 lenis-scroller">
                {previewItems.map((tpl, idx) => {
                  const checked = !excludedItemIds[tpl.id];
                  const destFreq =
                    targetFreqMode === 'SAME'
                      ? normalizePmFrequencyLabel(tpl.frekuensi)
                      : targetFreqMode;
                  return (
                    <label
                      key={tpl.id}
                      className={`px-3.5 py-2 flex items-start gap-2.5 cursor-pointer transition-colors ${
                        checked
                          ? 'bg-white dark:bg-[#152033] hover:bg-slate-50 dark:hover:bg-white/[0.02]'
                          : 'bg-slate-50/70 dark:bg-[#0b1220]/50 opacity-55'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => handleToggleItemSelection(tpl.id)}
                        className="mt-0.5 w-4 h-4 accent-amber-600 dark:accent-[#f59e0b] cursor-pointer shrink-0"
                      />
                      <span className="font-mono text-[10.5px] text-slate-500 dark:text-slate-400 w-5 shrink-0 pt-0.5 tabular-nums">
                        {idx + 1}.
                      </span>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                            {tpl.pertanyaan}
                          </span>
                          <span className="px-1.5 py-0.2 rounded bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/50 dark:border-[#f59e0b]/40 text-[10px] font-medium text-amber-800 dark:text-amber-300">
                            {destFreq}
                          </span>
                          <span className="px-1.5 py-0.2 rounded bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700 text-[10px] text-slate-600 dark:text-slate-300">
                            {PM_INPUT_TYPE_LABELS[tpl.tipe] || tpl.tipe}
                            {tpl.satuan ? ` (${tpl.satuan})` : ''}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          Standar: {tpl.parameter_standar || 'Kondisi baik & berfungsi normal'}
                        </p>
                      </div>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* =================================================================== */}
        {/* 3. OPSI PENYALINAN: MERGE/APPEND vs REPLACE + AKTIFKAN ITEM PM (ON) */}
        {/* =================================================================== */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-300">
              Mode Jika Mesin Tujuan Sudah Memiliki Item PM
            </label>
            {targetsWithExistingItems.length > 0 && (
              <span className="text-[11px] font-medium text-amber-800 dark:text-amber-300">
                {targetsWithExistingItems.length} dari {selectedTargetMachines.length} mesin tujuan sudah memiliki item eksisting
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <label
              className={`rounded-xl border p-3 flex items-start gap-2.5 cursor-pointer transition-colors ${
                copyMode === 'merge'
                  ? 'bg-emerald-50/70 dark:bg-emerald-500/12 border-emerald-500/55'
                  : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/70 hover:border-slate-300 dark:hover:border-slate-600'
              }`}
            >
              <input
                type="radio"
                name="pm_copy_mode"
                checked={copyMode === 'merge'}
                onChange={() => setCopyMode('merge')}
                className="mt-0.5 accent-emerald-600 cursor-pointer shrink-0"
              />
              <div className="space-y-0.5">
                <span className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] block">
                  Tambahkan (Merge / Append)
                </span>
                <span className="text-[11px] text-[#475569] dark:text-slate-400 block">
                  Item baru ditambahkan di bawah item lama tanpa menghapus item eksisting pada mesin tujuan.
                </span>
              </div>
            </label>

            <label
              className={`rounded-xl border p-3 flex items-start gap-2.5 cursor-pointer transition-colors ${
                copyMode === 'replace'
                  ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-500/60'
                  : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/70 hover:border-slate-300 dark:hover:border-slate-600'
              }`}
            >
              <input
                type="radio"
                name="pm_copy_mode"
                checked={copyMode === 'replace'}
                onChange={() => setCopyMode('replace')}
                className="mt-0.5 accent-amber-600 cursor-pointer shrink-0"
              />
              <div className="space-y-0.5">
                <span className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] block">
                  Timpa Semua (Replace)
                </span>
                <span className="text-[11px] text-[#475569] dark:text-slate-400 block">
                  Ganti seluruh item lama pada mesin tujuan sesuai frekuensi yang disalin dengan item baru.
                </span>
              </div>
            </label>
          </div>

          {copyMode === 'replace' && (
            <div className="rounded-xl border border-amber-500/55 bg-amber-50 dark:bg-amber-500/15 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
              <FlaticonIcon
                name="triangle-warning"
                variant="sr"
                size="sm"
                className="text-amber-700 dark:text-amber-300 mt-0.5 shrink-0"
              />
              <div>
                <p className="font-semibold">Peringatan Mode Timpa Semua (Replace)</p>
                <p className="text-[11px] mt-0.5 leading-relaxed">
                  Seluruh master item checklist lama pada{' '}
                  <strong>
                    {selectedTargetMachines.length || 1} mesin tujuan
                  </strong>{' '}
                  (
                  {effectiveSourceFreq === 'ALL' && targetFreqMode === 'SAME'
                    ? 'semua frekuensi'
                    : `frekuensi ${targetFreqMode === 'SAME' ? effectiveSourceFreq : targetFreqMode}`}
                  ) akan diganti dengan {selectedItems.length} item baru. Riwayat / History PM yang sudah pernah tersimpan tetap aman dan tidak berubah.
                </p>
              </div>
            </div>
          )}

          {/* Opsi Tambahan: Sekalian Aktifkan (ON) Item PM pada Mesin Tujuan */}
          <label className="rounded-xl border border-slate-200 dark:border-slate-700/70 bg-slate-50 dark:bg-[#0b1220] px-3.5 py-2.5 flex items-start gap-2.5 cursor-pointer hover:border-emerald-500/45 transition-colors">
            <input
              type="checkbox"
              checked={enablePmItemsOnTargets}
              onChange={(e) => setEnablePmItemsOnTargets(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-emerald-600 cursor-pointer shrink-0"
            />
            <div className="space-y-0.5">
              <span className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] block">
                Sekalian aktifkan (ON) Item PM pada mesin tujuan setelah selesai menyalin
              </span>
              <span className="text-[11px] text-[#475569] dark:text-slate-400 block">
                Mengubah toggle <span className="font-mono">pm_items_enabled</span> mesin tujuan menjadi <strong>ON</strong> agar form checklist PM langsung aktif untuk teknisi.
              </span>
            </div>
          </label>
        </div>
      </div>
    </DraggableModal>
  );
};
