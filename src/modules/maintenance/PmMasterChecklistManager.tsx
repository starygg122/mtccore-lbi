import React, { useMemo, useState } from 'react';
import type { AssetLokasi, MasterAssetFull } from '../../hooks/useMasterDatabaseQueries';
import {
  useMasterAreas,
  useMasterBuildings,
  useMasterRooms,
} from '../../hooks/useActivityFr43Queries';
import { formatBuildingDropdownLabel } from '../../lib/masterAutoNumber';
import {
  PM_CANONICAL_GROUPS,
  doesAssetBelongToBuilding,
  doesBuildingBelongToPmGroup,
  formatPmGroupDisplayLabel,
  resolveAssetPmGroup,
} from '../../lib/roomCascading';
import {
  normalizePmFrequencyLabel,
  useDeletePmChecklistTemplate,
  useReorderPmChecklistTemplates,
  useSavePmChecklistTemplate,
  useSetPmPhotoPolicy,
  useTogglePmItemsEnabled,
  type PmChecklistInputType,
  type PmChecklistTemplate,
  type PmFrequency,
  type PmPlanRecord,
} from '../../hooks/useMaintenanceQueries';
import {
  PM_INPUT_TYPE_LABELS,
  STANDARD_PM_FREQUENCIES,
  buildCanonicalMesinKunci,
  doesTemplateMatchMachine,
  resolveEffectiveSchedulePhotoPolicy,
} from '../../utils/pmChecklistMatching';
import { isAdminOrSuper } from '../../lib/rbac';
import { useTabStore } from '../../stores/useTabStore';
import { useShiftSessionStore } from '../../store/useShiftSessionStore';
import { InstantSearchInput } from '../../components/ui/InstantSearchInput';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import { PmItemsToggleSwitch } from '../../components/maintenance/PmItemsToggleSwitch';
import {
  PmCopyChecklistModal,
  type PmCopyDirection,
} from './PmCopyChecklistModal';

export interface PmMasterChecklistManagerProps {
  assets: MasterAssetFull[];
  plans: PmPlanRecord[];
  templates: PmChecklistTemplate[];
  initialAssetId?: string | null;
  initialMesinKunci?: string | null;
  initialMachineName?: string | null;
  initialLokasi?: string | null;
  initialFrekuensi?: PmFrequency | string | null;
  compactModalMode?: boolean;
}

interface MachineGroupOption {
  key: string;
  assetId: string | null;
  asset: MasterAssetFull | null;
  machineName: string;
  assetCode: string;
  lokasi: string;
  mesinKunci: string;
  totalItems: number;
  pmItemsEnabled: boolean;
  activePlanFreqs: Set<PmFrequency>;
}

interface ItemFormState {
  id?: string;
  urutan: number;
  frekuensi: PmFrequency;
  pertanyaan: string;
  parameter_standar: string;
  tipe: PmChecklistInputType;
  satuan: string;
  wajib_foto: boolean;
}

export const PmMasterChecklistManager: React.FC<PmMasterChecklistManagerProps> = ({
  assets,
  plans,
  templates,
  initialAssetId,
  initialMesinKunci,
  initialMachineName,
  initialLokasi,
  initialFrekuensi,
  compactModalMode = false,
}) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const showRealtimeToast = useShiftSessionStore((s) => s.showRealtimeToast);
  const canAdminManage = isAdminOrSuper(currentUser?.role);

  const saveTpl = useSavePmChecklistTemplate();
  const deleteTpl = useDeletePmChecklistTemplate();
  const reorderTpl = useReorderPmChecklistTemplates();
  const setPhotoPolicy = useSetPmPhotoPolicy();
  const togglePmItems = useTogglePmItemsEnabled();

  const { data: buildings = [] } = useMasterBuildings();
  const { data: allRooms = [] } = useMasterRooms();
  const { data: areas = [] } = useMasterAreas();
  const activeBuildings = useMemo(
    () => buildings.filter((b) => b.is_active !== false),
    [buildings]
  );

  // Build unified machine catalogue (Master Assets + any unlinked legacy mesin_kunci groups)
  const machineGroups = useMemo<MachineGroupOption[]>(() => {
    const activeAssets = assets.filter((a) => a.status !== 'Disposed');
    const result: MachineGroupOption[] = [];
    const matchedTemplateIds = new Set<string>();

    for (const a of activeAssets) {
      const dynamicLokasi = resolveAssetPmGroup(a, buildings, allRooms, areas);
      const canonicalKey = buildCanonicalMesinKunci(dynamicLokasi, a.asset_name);
      const matchingTpls = templates.filter(
        (t) =>
          t.is_active &&
          doesTemplateMatchMachine(t, {
            assetId: a.id,
            assetCode: a.asset_code,
            machineName: a.asset_name,
            lokasi: dynamicLokasi,
            mesinKunci: canonicalKey,
          })
      );
      for (const t of matchingTpls) matchedTemplateIds.add(t.id);

      const matchingPlans = plans.filter(
        (p) =>
          p.is_active &&
          (p.asset_id === a.id ||
            (p.lokasi.trim().toLowerCase() === dynamicLokasi.trim().toLowerCase() &&
              p.mesin.trim().toLowerCase() === a.asset_name.trim().toLowerCase()))
      );
      const freqSet = new Set<PmFrequency>(
        matchingPlans.map((p) => normalizePmFrequencyLabel(p.frekuensi, p.catatan))
      );

      result.push({
        key: `asset:${a.id}`,
        assetId: a.id,
        asset: a,
        machineName: a.asset_name,
        assetCode: a.asset_code,
        lokasi: dynamicLokasi,
        mesinKunci: canonicalKey,
        totalItems: matchingTpls.length,
        pmItemsEnabled: Boolean(a.pm_items_enabled),
        activePlanFreqs: freqSet,
      });
    }

    // Include any unlinked legacy mesin_kunci groups so nothing is hidden
    const orphanByKey = new Map<string, PmChecklistTemplate[]>();
    for (const t of templates) {
      if (!t.is_active || matchedTemplateIds.has(t.id)) continue;
      const k = t.mesin_kunci.trim().toLowerCase();
      if (!k) continue;
      const arr = orphanByKey.get(k) || [];
      arr.push(t);
      orphanByKey.set(k, arr);
    }

    for (const [k, list] of orphanByKey.entries()) {
      const parts = k.split('|');
      const lokasiLabel = parts.length > 1 ? parts[0].toUpperCase() : 'Custom / Umum';
      const machineLabel = parts.length > 1 ? parts.slice(1).join('|') : k;
      result.push({
        key: `kunci:${k}`,
        assetId: null,
        asset: null,
        machineName: machineLabel,
        assetCode: 'CUSTOM',
        lokasi: lokasiLabel,
        mesinKunci: k,
        totalItems: list.length,
        pmItemsEnabled: plans.some(
          (p) =>
            p.is_active &&
            `${p.lokasi.trim().toLowerCase()}|${p.mesin.trim().toLowerCase()}` === k &&
            Boolean(p.pm_items_enabled)
        ),
        activePlanFreqs: new Set<PmFrequency>(),
      });
    }

    // If modal was opened for an ad-hoc machine name not in master_assets
    if (
      initialMachineName &&
      !result.some(
        (g) =>
          (initialAssetId && g.assetId === initialAssetId) ||
          g.machineName.trim().toLowerCase() === initialMachineName.trim().toLowerCase()
      )
    ) {
      const adhocKunci =
        initialMesinKunci || buildCanonicalMesinKunci(initialLokasi, initialMachineName);
      result.unshift({
        key: `adhoc:${adhocKunci}`,
        assetId: null,
        asset: null,
        machineName: initialMachineName,
        assetCode: 'MANUAL',
        lokasi: initialLokasi || 'Mesin LBI 1',
        mesinKunci: adhocKunci,
        totalItems: 0,
        pmItemsEnabled: false,
        activePlanFreqs: new Set<PmFrequency>(),
      });
    }

    return result;
  }, [
    assets,
    plans,
    templates,
    buildings,
    allRooms,
    areas,
    initialAssetId,
    initialMesinKunci,
    initialMachineName,
    initialLokasi,
  ]);

  const defaultSelectedGroupKey = useMemo(() => {
    if (initialAssetId) {
      const byAsset = machineGroups.find((g) => g.assetId === initialAssetId);
      if (byAsset) return byAsset.key;
    }
    if (initialMesinKunci) {
      const low = initialMesinKunci.trim().toLowerCase();
      const byKunci = machineGroups.find((g) => g.mesinKunci === low);
      if (byKunci) return byKunci.key;
    }
    if (initialMachineName) {
      const low = initialMachineName.trim().toLowerCase();
      const byName = machineGroups.find((g) => g.machineName.trim().toLowerCase() === low);
      if (byName) return byName.key;
    }
    const withItems = machineGroups.find((g) => g.totalItems > 0);
    return withItems?.key || machineGroups[0]?.key || '';
  }, [machineGroups, initialAssetId, initialMesinKunci, initialMachineName]);

  const [machineSearch, setMachineSearch] = useState('');
  const [groupFilterId, setGroupFilterId] = useState<'all' | AssetLokasi>('all');
  const [buildingFilterId, setBuildingFilterId] = useState<string>('all');
  const [onlyWithChecklist, setOnlyWithChecklist] = useState(false);

  const relevantBuildings = useMemo(
    () =>
      groupFilterId === 'all'
        ? activeBuildings
        : activeBuildings.filter((b) => doesBuildingBelongToPmGroup(b, groupFilterId)),
    [activeBuildings, groupFilterId]
  );
  const effectiveBuildingFilterId = useMemo(() => {
    if (buildingFilterId === 'all') return 'all';
    if (buildings.length > 0 && !relevantBuildings.some((b) => b.id === buildingFilterId)) {
      return 'all';
    }
    return buildingFilterId;
  }, [buildingFilterId, buildings.length, relevantBuildings]);
  const [selectedGroupKeyState, setSelectedGroupKeyState] = useState<string | null>(null);
  const [selectedFreqState, setSelectedFreqState] = useState<PmFrequency | null>(() =>
    initialFrekuensi ? normalizePmFrequencyLabel(initialFrekuensi) : null
  );

  const selectedGroupKey = selectedGroupKeyState ?? defaultSelectedGroupKey;
  const activeGroup = useMemo(
    () =>
      machineGroups.find((g) => g.key === selectedGroupKey) ||
      machineGroups[0] ||
      null,
    [machineGroups, selectedGroupKey]
  );

  // Templates belonging to activeGroup across all frequencies
  const groupTemplatesAllFreq = useMemo(() => {
    if (!activeGroup) return [] as PmChecklistTemplate[];
    return templates.filter(
      (t) =>
        t.is_active &&
        doesTemplateMatchMachine(t, {
          assetId: activeGroup.assetId,
          assetCode: activeGroup.assetCode,
          machineName: activeGroup.machineName,
          lokasi: activeGroup.lokasi,
          mesinKunci: activeGroup.mesinKunci,
        })
    );
  }, [templates, activeGroup]);

  const countByFrequency = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const f of STANDARD_PM_FREQUENCIES) counts[f] = 0;
    for (const t of groupTemplatesAllFreq) {
      const nf = normalizePmFrequencyLabel(t.frekuensi);
      counts[nf] = (counts[nf] || 0) + 1;
    }
    return counts;
  }, [groupTemplatesAllFreq]);

  // Auto-pick best default frequency for the active machine when user hasn't clicked a frequency tab
  const activeFreq = useMemo<PmFrequency>(() => {
    if (selectedFreqState) return selectedFreqState;
    for (const f of STANDARD_PM_FREQUENCIES) {
      if ((countByFrequency[f] || 0) > 0) return f;
    }
    if (activeGroup && activeGroup.activePlanFreqs.size > 0) {
      const firstPlanFreq = Array.from(activeGroup.activePlanFreqs)[0];
      if (firstPlanFreq) return firstPlanFreq;
    }
    return 'Bulanan';
  }, [selectedFreqState, countByFrequency, activeGroup]);

  const currentItems = useMemo(() => {
    return groupTemplatesAllFreq
      .filter((t) => normalizePmFrequencyLabel(t.frekuensi) === activeFreq)
      .sort((a, b) => a.urutan - b.urutan || a.kode.localeCompare(b.kode, 'id'));
  }, [groupTemplatesAllFreq, activeFreq]);

  const matchingSchedulePlan = useMemo(() => {
    if (!activeGroup) return null;
    return (
      plans.find(
        (p) =>
          p.is_active &&
          (activeGroup.assetId
            ? p.asset_id === activeGroup.assetId
            : p.mesin.trim().toLowerCase() === activeGroup.machineName.trim().toLowerCase()) &&
          normalizePmFrequencyLabel(p.frekuensi, p.catatan) === activeFreq
      ) || null
    );
  }, [plans, activeGroup, activeFreq]);

  const photoPolicy = useMemo(
    () =>
      resolveEffectiveSchedulePhotoPolicy({
        asset: activeGroup?.asset || null,
        plan: matchingSchedulePlan,
        allPlans: plans,
        frekuensi: activeFreq,
      }),
    [activeGroup, matchingSchedulePlan, plans, activeFreq]
  );

  const filteredMachines = useMemo(() => {
    const q = machineSearch.trim().toLowerCase();
    return machineGroups.filter((g) => {
      if (groupFilterId !== 'all' && g.lokasi !== groupFilterId) {
        return false;
      }
      if (effectiveBuildingFilterId !== 'all') {
        const target = g.asset || { lokasi: g.lokasi };
        if (!doesAssetBelongToBuilding(target, effectiveBuildingFilterId, buildings, allRooms, areas)) {
          return false;
        }
      }
      if (onlyWithChecklist && g.totalItems === 0) return false;
      if (!q) return true;
      return (
        g.machineName.toLowerCase().includes(q) ||
        g.assetCode.toLowerCase().includes(q) ||
        (g.asset?.room_code || '').toLowerCase().includes(q) ||
        (g.asset?.master_rooms?.room_name || '').toLowerCase().includes(q) ||
        g.lokasi.toLowerCase().includes(q) ||
        formatPmGroupDisplayLabel(g.lokasi).toLowerCase().includes(q) ||
        g.mesinKunci.toLowerCase().includes(q)
      );
    });
  }, [machineGroups, groupFilterId, effectiveBuildingFilterId, buildings, allRooms, areas, onlyWithChecklist, machineSearch]);

  // Modal Tambah / Edit Item
  const [formOpen, setFormOpen] = useState(false);
  const [itemForm, setItemForm] = useState<ItemFormState>({
    urutan: 1,
    frekuensi: 'Bulanan',
    pertanyaan: '',
    parameter_standar: '',
    tipe: 'ok_ng',
    satuan: '',
    wajib_foto: true,
  });

  // Modal Salin Daftar Item PM (Tarik dari Mesin Lain / Batch Salin ke Mesin Lain)
  const [copyModalState, setCopyModalState] = useState<{
    open: boolean;
    direction: PmCopyDirection;
    nonce: number;
  }>({ open: false, direction: 'pull', nonce: 0 });

  // Drag & Drop Reorder State
  const [draggedItemId, setDraggedItemId] = useState<string | null>(null);
  const [dragOverItemId, setDragOverItemId] = useState<string | null>(null);

  const openCreateModal = () => {
    if (!canAdminManage || !activeGroup) return;
    setItemForm({
      id: undefined,
      urutan: currentItems.length + 1,
      frekuensi: activeFreq,
      pertanyaan: '',
      parameter_standar: 'Kondisi baik, bersih & berfungsi normal',
      tipe: 'ok_ng',
      satuan: '',
      wajib_foto: true,
    });
    setFormOpen(true);
  };

  const openEditModal = (tpl: PmChecklistTemplate) => {
    if (!canAdminManage) return;
    setItemForm({
      id: tpl.id,
      urutan: tpl.urutan,
      frekuensi: normalizePmFrequencyLabel(tpl.frekuensi),
      pertanyaan: tpl.pertanyaan,
      parameter_standar: tpl.parameter_standar || 'Kondisi baik & berfungsi normal',
      tipe: tpl.tipe,
      satuan: tpl.satuan || '',
      wajib_foto: tpl.wajib_foto !== false,
    });
    setFormOpen(true);
  };

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canAdminManage || !activeGroup) return;
    if (!itemForm.pertanyaan.trim()) {
      showRealtimeToast('Nama Item Cek wajib diisi.', 'warning', 3000);
      return;
    }
    if (!itemForm.parameter_standar.trim()) {
      showRealtimeToast('Parameter Standar / Kriteria OK wajib diisi.', 'warning', 3000);
      return;
    }

    try {
      await saveTpl.mutateAsync({
        id: itemForm.id,
        asset_id: activeGroup.assetId,
        mesin_kunci: activeGroup.mesinKunci,
        frekuensi: itemForm.frekuensi,
        urutan: Math.max(1, Number(itemForm.urutan) || 1),
        pertanyaan: itemForm.pertanyaan.trim(),
        parameter_standar: itemForm.parameter_standar.trim(),
        tipe: itemForm.tipe,
        satuan:
          itemForm.tipe === 'angka' || itemForm.tipe === 'ok_ng_nilai'
            ? itemForm.satuan.trim()
            : '',
        wajib_foto: itemForm.wajib_foto,
        is_active: true,
      });
      setSelectedFreqState(itemForm.frekuensi);
      setFormOpen(false);
      showRealtimeToast(
        itemForm.id
          ? 'Item checklist PM berhasil diperbarui.'
          : 'Item checklist PM baru berhasil ditambahkan.',
        'info',
        3000
      );
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Gagal menyimpan item checklist PM.');
    }
  };

  const handleDeleteItem = async (tpl: PmChecklistTemplate) => {
    if (!canAdminManage) return;
    if (
      !window.confirm(
        `Hapus Item Cek #${tpl.urutan} "${tpl.pertanyaan}" (${activeFreq}) pada ${activeGroup?.machineName || 'mesin ini'}?`
      )
    ) {
      return;
    }
    try {
      await deleteTpl.mutateAsync(tpl.id);
      showRealtimeToast('Item checklist dihapus & urutan dirapikan otomatis.', 'info', 3000);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Gagal menghapus item checklist PM.');
    }
  };

  const handleToggleItemPhotoInline = async (tpl: PmChecklistTemplate) => {
    if (!canAdminManage) return;
    try {
      await saveTpl.mutateAsync({
        id: tpl.id,
        asset_id: tpl.asset_id,
        mesin_kunci: tpl.mesin_kunci,
        frekuensi: tpl.frekuensi,
        urutan: tpl.urutan,
        pertanyaan: tpl.pertanyaan,
        parameter_standar: tpl.parameter_standar,
        tipe: tpl.tipe,
        satuan: tpl.satuan,
        wajib_foto: !tpl.wajib_foto,
        is_active: true,
      });
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Gagal mengubah status wajib foto item.');
    }
  };

  const applyNewOrder = async (orderedList: PmChecklistTemplate[]) => {
    if (!canAdminManage || orderedList.length === 0) return;
    const payload = orderedList.map((item, idx) => ({
      id: item.id,
      urutan: idx + 1,
    }));
    try {
      await reorderTpl.mutateAsync(payload);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Gagal memperbarui urutan item checklist.');
    }
  };

  const handleMoveUpDown = async (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= currentItems.length) return;
    const copy = [...currentItems];
    const tmp = copy[index];
    copy[index] = copy[targetIdx];
    copy[targetIdx] = tmp;
    await applyNewOrder(copy);
  };

  const handleDropReorder = async (targetId: string) => {
    if (!draggedItemId || draggedItemId === targetId) {
      setDraggedItemId(null);
      setDragOverItemId(null);
      return;
    }
    const fromIdx = currentItems.findIndex((x) => x.id === draggedItemId);
    const toIdx = currentItems.findIndex((x) => x.id === targetId);
    setDraggedItemId(null);
    setDragOverItemId(null);
    if (fromIdx === -1 || toIdx === -1) return;

    const copy = [...currentItems];
    const [moved] = copy.splice(fromIdx, 1);
    copy.splice(toIdx, 0, moved);
    await applyNewOrder(copy);
  };

  const handleToggleActiveMachineItems = async (nextEnabled: boolean) => {
    if (!canAdminManage || !activeGroup) return;
    if (!activeGroup.assetId && !matchingSchedulePlan) {
      showRealtimeToast(
        'Mesin ini belum terdaftar di Master Aset atau Plan PM sehingga status Item PM tidak dapat disimpan.',
        'warning',
        4000
      );
      return;
    }
    try {
      await togglePmItems.mutateAsync({
        scope: 'single',
        enabled: nextEnabled,
        assetId: activeGroup.assetId,
        planId: matchingSchedulePlan?.id || null,
        lokasi: activeGroup.lokasi,
        mesin: activeGroup.machineName,
      });
      showRealtimeToast(
        nextEnabled
          ? `Item PM ${activeGroup.machineName} diaktifkan`
          : `Item PM ${activeGroup.machineName} dinonaktifkan`,
        nextEnabled ? 'info' : 'warning',
        3200
      );
    } catch (err: unknown) {
      showRealtimeToast(
        err instanceof Error ? err.message : 'Gagal mengubah status Item PM mesin.',
        'danger',
        4500
      );
    }
  };

  const handleToggleGlobalAssetPhoto = async () => {
    if (!canAdminManage || !activeGroup?.assetId) return;
    const nextVal = !photoPolicy.assetWajibFoto;
    try {
      await setPhotoPolicy.mutateAsync({
        scope: 'asset',
        wajib_foto: nextVal,
        asset_id: activeGroup.assetId,
      });
      showRealtimeToast(
        nextVal
          ? `Aturan Wajib Foto Teknisi DIAKTIFKAN untuk mesin ${activeGroup.machineName}.`
          : `Aturan Wajib Foto Teknisi DIMATIKAN untuk seluruh jadwal mesin ${activeGroup.machineName}.`,
        'info',
        3500
      );
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Gagal mengubah aturan wajib foto mesin.');
    }
  };

  const handleToggleSchedulePhoto = async () => {
    if (!canAdminManage || !activeGroup) return;
    const nextVal = !photoPolicy.planWajibFoto;
    try {
      if (matchingSchedulePlan || activeGroup.assetId) {
        await setPhotoPolicy.mutateAsync({
          scope: 'schedule',
          wajib_foto: nextVal,
          plan_id: matchingSchedulePlan?.id || null,
          asset_id: activeGroup.assetId,
          frekuensi: activeFreq,
        });
      }
      if (!matchingSchedulePlan && currentItems.length > 0) {
        await setPhotoPolicy.mutateAsync({
          scope: 'all_items',
          wajib_foto: nextVal,
          asset_id: activeGroup.assetId,
          mesin_kunci: activeGroup.mesinKunci,
          frekuensi: activeFreq,
        });
      }
      showRealtimeToast(
        nextVal
          ? `Wajib Foto Teknisi DIAKTIFKAN pada jadwal ${activeFreq}.`
          : `Wajib Foto Teknisi DIMATIKAN pada jadwal ${activeFreq}.`,
        'info',
        3500
      );
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Gagal mengubah aturan wajib foto jadwal.');
    }
  };

  const handleBulkItemsPhoto = async (enable: boolean) => {
    if (!canAdminManage || !activeGroup || currentItems.length === 0) return;
    try {
      await setPhotoPolicy.mutateAsync({
        scope: 'all_items',
        wajib_foto: enable,
        asset_id: activeGroup.assetId,
        mesin_kunci: activeGroup.mesinKunci,
        frekuensi: activeFreq,
      });
      showRealtimeToast(
        `Seluruh ${currentItems.length} item (${activeFreq}) diset Wajib Foto: ${enable ? 'ON' : 'OFF'}.`,
        'info',
        3000
      );
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Gagal mengubah aturan foto semua item.');
    }
  };

  if (!canAdminManage) {
    return (
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-6 text-center space-y-2">
        <FlaticonIcon name="lock" variant="sr" size="xl" className="text-amber-700 dark:text-amber-300 mx-auto" />
        <h3 className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc]">
          Pengaturan Master Item Checklist Khusus Admin &amp; Super Admin
        </h3>
        <p className="text-xs text-[#475569] dark:text-slate-400">
          Hanya role Admin dan Super Admin yang dapat menambah, mengubah, mengurutkan, atau mematikan aturan wajib foto item checklist PM.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3.5 w-full">
      <div
        className={`grid grid-cols-1 ${
          compactModalMode ? 'lg:grid-cols-1' : 'xl:grid-cols-12'
        } gap-3.5 items-start`}
      >
        {/* PANEL KIRI: Daftar Mesin / Aset (Disembunyikan bila dibuka dari modal 1 mesin spesifik) */}
        {!compactModalMode && (
          <div className="xl:col-span-4 bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-3.5 space-y-3 shadow-[var(--shadow-luxury-card)]">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">Pilih Mesin / Aset</h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {filteredMachines.length} mesin ditampilkan
                </p>
              </div>
              <label className="inline-flex items-center gap-1.5 text-[11px] text-[#475569] dark:text-slate-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={onlyWithChecklist}
                  onChange={(e) => setOnlyWithChecklist(e.target.checked)}
                  className="accent-amber-600 dark:accent-[#f59e0b]"
                />
                <span>Sudah ada item</span>
              </label>
            </div>

            <div className="space-y-2">
              <InstantSearchInput
                value={machineSearch}
                onChange={setMachineSearch}
                placeholder="Cari nama mesin, kode aset, atau RMXX..."
                className="w-full"
              />
              <SearchableSelect
                value={groupFilterId}
                onChange={(val) => {
                  const nextG = (val || 'all') as 'all' | AssetLokasi;
                  setGroupFilterId(nextG);
                  if (buildingFilterId !== 'all' && nextG !== 'all') {
                    const currB = activeBuildings.find((b) => b.id === buildingFilterId);
                    if (!currB || !doesBuildingBelongToPmGroup(currB, nextG)) {
                      setBuildingFilterId('all');
                    }
                  }
                }}
                className="luxury-input w-full px-3 py-1.5 rounded-xl text-xs"
              >
                <option value="all">Semua Grup PM (4)</option>
                {PM_CANONICAL_GROUPS.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.label}
                  </option>
                ))}
              </SearchableSelect>
              <SearchableSelect
                value={effectiveBuildingFilterId}
                onChange={(val) => setBuildingFilterId(val || 'all')}
                className="luxury-input w-full px-3 py-1.5 rounded-xl text-xs"
              >
                <option value="all">Semua Gedung ({relevantBuildings.length})</option>
                {relevantBuildings.map((b) => (
                  <option key={b.id} value={b.id}>
                    {formatBuildingDropdownLabel(b)}
                  </option>
                ))}
              </SearchableSelect>
            </div>

            <div className="max-h-[58vh] overflow-y-auto space-y-1.5 pr-1 lenis-scroller">
              {filteredMachines.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-6">
                  Tidak ada mesin yang cocok dengan pencarian.
                </p>
              ) : (
                filteredMachines.map((g) => {
                  const selected = activeGroup?.key === g.key;
                  return (
                    <button
                      key={g.key}
                      type="button"
                      onClick={() => {
                        setSelectedGroupKeyState(g.key);
                        setSelectedFreqState(null);
                      }}
                      className={`w-full text-left px-3 py-2.5 rounded-xl border transition-colors cursor-pointer flex items-start justify-between gap-2 ${
                        selected
                          ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-[#0f172a] dark:text-[#f8fafc]'
                          : 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600'
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className="text-xs font-semibold truncate text-[#0f172a] dark:text-[#f8fafc]">
                          {g.machineName}
                        </p>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate font-mono">
                          {g.lokasi} · {g.assetCode}
                        </p>
                      </div>
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-semibold tabular-nums ${
                            g.totalItems > 0
                              ? 'bg-amber-50 dark:bg-[#f59e0b]/15 text-amber-800 dark:text-amber-300 border border-amber-400/60 dark:border-[#f59e0b]/40'
                              : 'bg-slate-50 dark:bg-[#0b1220] text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700/60'
                          }`}
                        >
                          {g.totalItems} item
                        </span>
                        <span
                          className={`px-1.5 py-0.2 rounded text-[9.5px] font-mono font-bold ${
                            g.pmItemsEnabled
                              ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35'
                              : 'bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-300/70 dark:border-slate-700'
                          }`}
                        >
                          {g.pmItemsEnabled ? 'ON' : 'OFF'}
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* PANEL KANAN: Frekuensi Tabs + Toggle Wajib Foto Global + Daftar Item Checklist */}
        <div
          className={`${
            compactModalMode ? 'lg:col-span-1' : 'xl:col-span-8'
          } bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 p-4 space-y-4 shadow-[var(--shadow-luxury-card)]`}
        >
          {!activeGroup ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              Pilih salah satu Mesin / Aset untuk mengelola Master Item Checklist PM.
            </div>
          ) : (
            <>
              {/* Header Mesin Terpilih & Kontrol Global Wajib Foto */}
              <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-700/60">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 inline-flex items-center gap-1.5">
                      <FlaticonIcon name="settings-sliders" variant="sr" size="xs" />
                      Master Checklist Mesin
                    </span>
                    <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-slate-100 dark:bg-[#1e293b] border border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-300">
                      {activeGroup.assetCode}
                    </span>
                    <span className="text-[11px] text-[#475569] dark:text-slate-400">{activeGroup.lokasi}</span>
                  </div>
                  <h3 className="text-base font-semibold text-[#0f172a] dark:text-[#f8fafc] leading-snug">
                    {activeGroup.machineName}
                  </h3>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {(activeGroup.assetId || matchingSchedulePlan) && (
                    <PmItemsToggleSwitch
                      prefixLabel="Item PM:"
                      enabled={activeGroup.pmItemsEnabled}
                      disabled={togglePmItems.isPending}
                      onToggle={(next) => void handleToggleActiveMachineItems(next)}
                      ariaLabel={`Toggle Item PM ${activeGroup.machineName}`}
                    />
                  )}
                  <TactileButton
                    variant="obsidian"
                    onClick={() =>
                      setCopyModalState({
                        open: true,
                        direction: 'pull',
                        nonce: Date.now(),
                      })
                    }
                    icon="copy"
                    className="px-3 py-1.5 text-xs"
                  >
                    Salin dari Mesin Lain
                  </TactileButton>

                  <TactileButton
                    variant="secondary"
                    disabled={activeGroup.totalItems === 0}
                    onClick={() =>
                      setCopyModalState({
                        open: true,
                        direction: 'push',
                        nonce: Date.now(),
                      })
                    }
                    icon="share"
                    className="px-3 py-1.5 text-xs"
                  >
                    Salin ke Mesin Lain...
                  </TactileButton>

                  <TactileButton
                    variant="gold"
                    onClick={openCreateModal}
                    icon="plus"
                    iconVariant="sr"
                    className="px-3.5 py-1.5 text-xs"
                  >
                    Tambah Item ({activeFreq})
                  </TactileButton>
                </div>
              </div>

              {/* Banner Status OFF di Editor Item (Hide, bukan hapus + tombol cepat Aktifkan Sekarang) */}
              {!activeGroup.pmItemsEnabled && (
                <div className="rounded-xl border border-slate-300/80 dark:border-slate-600/70 bg-slate-100/90 dark:bg-slate-800/70 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-xs">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-[11px]">
                      <span className="w-1.5 h-1.5 rounded-full bg-slate-500 dark:bg-slate-400" />
                      Status: OFF (Disembunyikan dari form input)
                    </span>
                    <span className="text-[11px] text-slate-600 dark:text-slate-300">
                      Anda tetap bebas menyusun atau mengedit daftar item PM di sini. Nyalakan toggle jika sudah siap digunakan teknisi.
                    </span>
                  </div>
                  {(activeGroup.assetId || matchingSchedulePlan) && (
                    <TactileButton
                      variant="emerald"
                      disabled={togglePmItems.isPending}
                      onClick={() => void handleToggleActiveMachineItems(true)}
                      icon="check"
                      iconVariant="sr"
                      className="px-3 py-1.5 text-[11px] shrink-0"
                    >
                      Aktifkan Sekarang
                    </TactileButton>
                  )}
                </div>
              )}

              {/* Filter Tab Frekuensi Jadwal */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-[#475569] dark:text-slate-400">
                  <span>Pilih Frekuensi Jadwal PM:</span>
                  <span>
                    Titik hijau menandakan frekuensi jadwal aktif di Plan PM mesin ini
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {STANDARD_PM_FREQUENCIES.map((freq) => {
                    const isSelected = activeFreq === freq;
                    const count = countByFrequency[freq] || 0;
                    const hasPlan = activeGroup.activePlanFreqs.has(freq);
                    return (
                      <button
                        key={freq}
                        type="button"
                        onClick={() => setSelectedFreqState(freq)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-medium border cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                          isSelected
                            ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 font-semibold'
                            : 'bg-slate-100 dark:bg-[#1e293b] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] hover:border-slate-300 dark:hover:border-slate-600'
                        }`}
                      >
                        {hasPlan && (
                          <span
                            title="Memiliki Plan PM aktif pada frekuensi ini"
                            className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"
                          />
                        )}
                        <span>{freq}</span>
                        <span
                          className={`px-1.5 py-0.2 rounded text-[10px] font-mono tabular-nums ${
                            isSelected
                              ? 'bg-amber-50 dark:bg-[#f59e0b]/15 text-amber-800 dark:text-amber-300'
                              : count > 0
                                ? 'bg-slate-100/80 dark:bg-white/[0.05] text-slate-700 dark:text-slate-200'
                                : 'bg-slate-50 dark:bg-[#0b1220] text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Bar Pengaturan Global Wajib Foto (Per Mesin & Per Jadwal Frekuensi) */}
              <div className="bg-slate-100 dark:bg-[#1e293b] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <FlaticonIcon name="camera" variant="sr" size="xs" className="text-amber-700 dark:text-amber-300" />
                    <span className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                      Aturan Wajib Foto Teknisi ({activeFreq})
                    </span>
                    <StatusBadge
                      tone={photoPolicy.globalWajibFoto ? 'normal' : 'waspada'}
                      dot
                      label={
                        photoPolicy.globalWajibFoto
                          ? 'Aktif (Mengikuti Toggle Item)'
                          : 'Dimatikan Global (Foto Opsional)'
                      }
                    />
                  </div>
                  <p className="text-[11px] text-[#475569] dark:text-slate-400">
                    Jika toggle global Mesin atau Jadwal dimatikan, Teknisi dapat menyelesaikan PM tanpa wajib foto. Admin &amp; Super Admin selalu bebas menyimpan dengan/tanpa foto.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {activeGroup.assetId && (
                    <button
                      type="button"
                      disabled={setPhotoPolicy.isPending}
                      onClick={() => void handleToggleGlobalAssetPhoto()}
                      className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                        photoPolicy.assetWajibFoto
                          ? 'bg-emerald-500/14 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                          : 'bg-amber-500/14 border-amber-500/40 text-amber-800 dark:text-amber-300'
                      }`}
                    >
                      <FlaticonIcon name="camera" size="xs" />
                      <span>Global Mesin: {photoPolicy.assetWajibFoto ? 'ON' : 'OFF'}</span>
                    </button>
                  )}

                  {(matchingSchedulePlan || activeGroup.assetId) && (
                    <button
                      type="button"
                      disabled={setPhotoPolicy.isPending}
                      onClick={() => void handleToggleSchedulePhoto()}
                      className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                        photoPolicy.planWajibFoto
                          ? 'bg-emerald-500/14 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                          : 'bg-amber-500/14 border-amber-500/40 text-amber-800 dark:text-amber-300'
                      }`}
                    >
                      <span>Jadwal {activeFreq}: {photoPolicy.planWajibFoto ? 'ON' : 'OFF'}</span>
                    </button>
                  )}

                  {currentItems.length > 0 && (
                    <div className="inline-flex items-center rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 p-0.5 text-[11px]">
                      <button
                        type="button"
                        disabled={setPhotoPolicy.isPending}
                        onClick={() => void handleBulkItemsPhoto(true)}
                        className="px-2 py-1 rounded text-emerald-700 dark:text-emerald-300 hover:bg-slate-100 dark:hover:bg-white/[0.08] cursor-pointer font-medium"
                        title="Aktifkan wajib foto pada seluruh item di frekuensi ini"
                      >
                        Semua Item ON
                      </button>
                      <button
                        type="button"
                        disabled={setPhotoPolicy.isPending}
                        onClick={() => void handleBulkItemsPhoto(false)}
                        className="px-2 py-1 rounded text-amber-800 dark:text-amber-300 hover:bg-slate-100 dark:hover:bg-white/[0.08] cursor-pointer font-medium"
                        title="Matikan wajib foto pada seluruh item di frekuensi ini"
                      >
                        Semua Item OFF
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Daftar Item Checklist pada Frekuensi Terpilih */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                    Daftar Item Checklist · Frekuensi {activeFreq} ({currentItems.length} Item)
                  </span>
                  {currentItems.length > 1 && (
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      Seret baris <strong className="text-amber-700 dark:text-amber-300 font-mono">⋮⋮</strong> atau klik ▲ / ▼ untuk mengurutkan
                    </span>
                  )}
                </div>

                {currentItems.length === 0 ? (
                  <div className="bg-slate-100 dark:bg-[#1e293b] rounded-xl border border-dashed border-slate-200 dark:border-slate-700/60 p-8 text-center space-y-2.5">
                    <p className="text-xs font-medium text-slate-700 dark:text-slate-200">
                      Belum ada master item checklist khusus untuk frekuensi{' '}
                      <strong className="text-amber-800 dark:text-amber-300">{activeFreq}</strong> pada mesin ini.
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Tambahkan poin pemeriksaan agar saat jadwal {activeFreq} dibuka, formulir menampilkan item sesuai standar mesin ini.
                    </p>
                    <div className="pt-1 flex justify-center gap-2">
                      <TactileButton
                        variant="gold"
                        onClick={openCreateModal}
                        icon="plus"
                        iconVariant="sr"
                        className="px-4 py-2 text-xs"
                      >
                        Tambah Item Cek Pertama ({activeFreq})
                      </TactileButton>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {currentItems.map((tpl, idx) => {
                      const effectiveItemPhoto = photoPolicy.globalWajibFoto && tpl.wajib_foto;
                      const isDragOver = dragOverItemId === tpl.id && draggedItemId !== tpl.id;
                      return (
                        <div
                          key={tpl.id}
                          draggable
                          onDragStart={() => setDraggedItemId(tpl.id)}
                          onDragOver={(e) => {
                            e.preventDefault();
                            setDragOverItemId(tpl.id);
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            void handleDropReorder(tpl.id);
                          }}
                          onDragEnd={() => {
                            setDraggedItemId(null);
                            setDragOverItemId(null);
                          }}
                          className={`bg-slate-100 dark:bg-[#1e293b] rounded-xl border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                            isDragOver
                              ? 'border-amber-500 dark:border-[#f59e0b] bg-amber-50 dark:bg-[#f59e0b]/15'
                              : 'border-slate-200 dark:border-slate-700/60 hover:border-slate-300 dark:hover:border-slate-600'
                          }`}
                        >
                          <div className="flex items-start gap-2.5 min-w-0 flex-1">
                            {/* Drag Handle & Nomor Urut */}
                            <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
                              <span
                                title="Seret untuk mengubah urutan"
                                className="text-slate-500 dark:text-slate-400 hover:text-amber-900 dark:hover:text-amber-200 cursor-grab active:cursor-grabbing font-mono text-sm select-none px-1"
                              >
                                ⋮⋮
                              </span>
                              <span className="w-7 h-7 rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300 font-mono text-xs font-semibold tabular-nums flex items-center justify-center">
                                {idx + 1}
                              </span>
                            </div>

                            {/* Detail Item Cek & Parameter Standar */}
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                                  {tpl.pertanyaan}
                                </span>
                                <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                                  ({tpl.kode})
                                </span>
                              </div>
                              <p className="text-[11px] text-[#475569] dark:text-slate-400">
                                <span className="text-slate-500 dark:text-slate-400">Standar / Kriteria OK:</span>{' '}
                                <span className="text-slate-700 dark:text-slate-200">
                                  {tpl.parameter_standar || 'Kondisi baik & berfungsi normal'}
                                </span>
                              </p>
                              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                <span className="px-2 py-0.5 rounded-md bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 text-[10px] font-medium text-slate-700 dark:text-slate-300">
                                  Input: {PM_INPUT_TYPE_LABELS[tpl.tipe] || tpl.tipe}
                                  {tpl.satuan ? ` (${tpl.satuan})` : ''}
                                </span>
                                <span className="px-2 py-0.5 rounded-md bg-slate-50 dark:bg-[#0b1220] border border-amber-400/60 dark:border-[#f59e0b]/40 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                                  {normalizePmFrequencyLabel(tpl.frekuensi)}
                                </span>
                              </div>
                            </div>
                          </div>

                          {/* Kontrol Kanan: Toggle Wajib Foto, Up/Down, Edit, Hapus */}
                          <div className="flex flex-wrap items-center gap-1.5 shrink-0 sm:justify-end">
                            <button
                              type="button"
                              onClick={() => void handleToggleItemPhotoInline(tpl)}
                              disabled={saveTpl.isPending}
                              title={
                                !photoPolicy.globalWajibFoto
                                  ? 'Toggle global mesin/jadwal sedang OFF (klik untuk tetap mengubah setting per item)'
                                  : 'Klik untuk mengubah aturan Wajib Foto Teknisi pada item ini'
                              }
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer transition-colors inline-flex items-center gap-1 ${
                                effectiveItemPhoto
                                  ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                                  : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400'
                              }`}
                            >
                              <FlaticonIcon name="camera" size="xs" />
                              <span>
                                Foto: {tpl.wajib_foto ? 'Wajib' : 'Opsional'}
                                {!photoPolicy.globalWajibFoto && tpl.wajib_foto ? ' (Global OFF)' : ''}
                              </span>
                            </button>

                            <div className="inline-flex items-center rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60">
                              <button
                                type="button"
                                disabled={idx === 0 || reorderTpl.isPending}
                                onClick={() => void handleMoveUpDown(idx, -1)}
                                title="Geser Naik"
                                className="p-1.5 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                              >
                                <FlaticonIcon name="angle-small-up" size="sm" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === currentItems.length - 1 || reorderTpl.isPending}
                                onClick={() => void handleMoveUpDown(idx, 1)}
                                title="Geser Turun"
                                className="p-1.5 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed border-l border-slate-200 dark:border-slate-700/60"
                              >
                                <FlaticonIcon name="angle-small-down" size="sm" />
                              </button>
                            </div>

                            <button
                              type="button"
                              onClick={() => openEditModal(tpl)}
                              title="Edit Item"
                              className="p-1.5 rounded-lg bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-200 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55 cursor-pointer"
                            >
                              <FlaticonIcon name="edit" size="xs" />
                            </button>

                            <button
                              type="button"
                              onClick={() => void handleDeleteItem(tpl)}
                              disabled={deleteTpl.isPending}
                              title="Hapus Item"
                              className="p-1.5 rounded-lg bg-rose-50 dark:bg-rose-500/15 border border-rose-500/25 text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                            >
                              <FlaticonIcon name="trash" size="xs" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Modal Form Tambah / Edit Item Checklist */}
      <DraggableModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={itemForm.id ? 'Edit Item Checklist PM' : 'Tambah Item Checklist PM'}
        icon="clipboard-list-check"
        size="md"
        footer={
          <>
            <TactileButton
              variant="secondary"
              onClick={() => setFormOpen(false)}
              className="px-4 py-2 text-xs"
            >
              Batal
            </TactileButton>
            <TactileButton
              variant="gold"
              disabled={saveTpl.isPending}
              onClick={(e) => void handleSaveItem(e)}
              icon="disk"
              iconVariant="sr"
              className="px-4 py-2 text-xs"
            >
              {saveTpl.isPending ? 'Menyimpan...' : 'Simpan Item Checklist'}
            </TactileButton>
          </>
        }
      >
        <form onSubmit={handleSaveItem} className="space-y-3 text-xs">
          <div className="bg-slate-100 dark:bg-[#1e293b] rounded-xl border border-slate-200 dark:border-slate-700/60 px-3 py-2 text-[11px] text-[#475569] dark:text-slate-400">
            Mesin / Aset:{' '}
            <strong className="text-[#0f172a] dark:text-[#f8fafc]">{activeGroup?.machineName || '-'}</strong> (
            {activeGroup?.lokasi || '-'})
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-[#475569] dark:text-slate-400 mb-1">
                1. Urutan / No *
              </label>
              <input
                type="number"
                min={1}
                required
                value={itemForm.urutan}
                onChange={(e) =>
                  setItemForm((s) => ({ ...s, urutan: Math.max(1, Number(e.target.value) || 1) }))
                }
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs tabular-nums"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-[11px] font-semibold text-[#475569] dark:text-slate-400 mb-1">
                2. Frekuensi Jadwal *
              </label>
              <SearchableSelect
                value={itemForm.frekuensi}
                onChange={(val) =>
                  setItemForm((s) => ({ ...s, frekuensi: val as PmFrequency }))
                }
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              >
                {STANDARD_PM_FREQUENCIES.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </SearchableSelect>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-[#475569] dark:text-slate-400 mb-1">
              3. Item Cek (Nama Poin Pemeriksaan) *
            </label>
            <input
              type="text"
              required
              value={itemForm.pertanyaan}
              onChange={(e) => setItemForm((s) => ({ ...s, pertanyaan: e.target.value }))}
              placeholder="Contoh: Pemeriksaan ketegangan V-Belt & kondisi pulley"
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-[#475569] dark:text-slate-400 mb-1">
              4. Parameter Standar / Kriteria OK *
            </label>
            <textarea
              rows={2}
              required
              value={itemForm.parameter_standar}
              onChange={(e) =>
                setItemForm((s) => ({ ...s, parameter_standar: e.target.value }))
              }
              placeholder="Contoh: Tidak retak/aus, defleksi 5-8 mm, pulley sejajar & tidak goyang"
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-semibold text-[#475569] dark:text-slate-400 mb-1">
                5. Tipe Input Aktual *
              </label>
              <SearchableSelect
                value={itemForm.tipe}
                onChange={(val) =>
                  setItemForm((s) => ({
                    ...s,
                    tipe: val as PmChecklistInputType,
                  }))
                }
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              >
                <option value="ok_ng">Pilihan OK / NG</option>
                <option value="ok_ng_nilai">Pilihan OK / NG + Nilai Ukur</option>
                <option value="angka">Angka Bebas / Nilai Ukur</option>
                <option value="teks">Teks Bebas</option>
              </SearchableSelect>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[#475569] dark:text-slate-400 mb-1">
                Satuan Ukur (Opsional)
              </label>
              <input
                type="text"
                disabled={itemForm.tipe !== 'angka' && itemForm.tipe !== 'ok_ng_nilai'}
                value={itemForm.satuan}
                onChange={(e) => setItemForm((s) => ({ ...s, satuan: e.target.value }))}
                placeholder="°C / Bar / Volt / A"
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              />
            </div>
          </div>

          <label className="bg-slate-100 dark:bg-[#1e293b] rounded-xl border border-slate-200 dark:border-slate-700/60 p-3 flex items-center justify-between gap-3 cursor-pointer">
            <div className="space-y-0.5">
              <span className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] block">
                6. Pengaturan Wajib Foto (Teknisi)
              </span>
              <span className="text-[11px] text-[#475569] dark:text-slate-400 block">
                Default ON. Jika ON, Teknisi wajib melampirkan foto pada poin pemeriksaan ini.
              </span>
            </div>
            <input
              type="checkbox"
              checked={itemForm.wajib_foto}
              onChange={(e) => setItemForm((s) => ({ ...s, wajib_foto: e.target.checked }))}
              className="w-4 h-4 accent-amber-600 dark:accent-[#f59e0b] cursor-pointer shrink-0"
            />
          </label>
        </form>
      </DraggableModal>

      {/* Modal Copy Daftar Item PM Antar Mesin (Tarik 1-ke-1 & Batch Multi-Mesin) */}
      <PmCopyChecklistModal
        key={`pm-copy-editor-${copyModalState.nonce}`}
        open={copyModalState.open}
        onClose={() => setCopyModalState((s) => ({ ...s, open: false }))}
        direction={copyModalState.direction}
        initialTarget={
          copyModalState.direction === 'pull' && activeGroup
            ? {
                assetId: activeGroup.assetId,
                planId: matchingSchedulePlan?.id || null,
                machineName: activeGroup.machineName,
                lokasi: activeGroup.lokasi,
                mesinKunci: activeGroup.mesinKunci,
                frekuensi: activeFreq,
              }
            : null
        }
        initialSource={
          copyModalState.direction === 'push' && activeGroup
            ? {
                assetId: activeGroup.assetId,
                planId: matchingSchedulePlan?.id || null,
                machineName: activeGroup.machineName,
                lokasi: activeGroup.lokasi,
                mesinKunci: activeGroup.mesinKunci,
                frekuensi: activeFreq,
              }
            : null
        }
        assetsProp={assets}
        plansProp={plans}
        templatesProp={templates}
      />
    </div>
  );
};
