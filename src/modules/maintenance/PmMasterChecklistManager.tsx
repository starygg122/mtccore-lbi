import React, { useMemo, useState } from 'react';
import type { MasterAssetFull } from '../../hooks/useMasterDatabaseQueries';
import {
  normalizePmFrequencyLabel,
  useCopyPmChecklistTemplates,
  useDeletePmChecklistTemplate,
  useReorderPmChecklistTemplates,
  useSavePmChecklistTemplate,
  useSetPmPhotoPolicy,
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
  const copyTpl = useCopyPmChecklistTemplates();

  // Build unified machine catalogue (Master Assets + any unlinked legacy mesin_kunci groups)
  const machineGroups = useMemo<MachineGroupOption[]>(() => {
    const activeAssets = assets.filter((a) => a.status !== 'Disposed');
    const result: MachineGroupOption[] = [];
    const matchedTemplateIds = new Set<string>();

    for (const a of activeAssets) {
      const canonicalKey = buildCanonicalMesinKunci(a.lokasi, a.asset_name);
      const matchingTpls = templates.filter(
        (t) =>
          t.is_active &&
          doesTemplateMatchMachine(t, {
            assetId: a.id,
            assetCode: a.asset_code,
            machineName: a.asset_name,
            lokasi: a.lokasi,
            mesinKunci: canonicalKey,
          })
      );
      for (const t of matchingTpls) matchedTemplateIds.add(t.id);

      const matchingPlans = plans.filter(
        (p) =>
          p.is_active &&
          (p.asset_id === a.id ||
            (p.lokasi.trim().toLowerCase() === a.lokasi.trim().toLowerCase() &&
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
        lokasi: a.lokasi,
        mesinKunci: canonicalKey,
        totalItems: matchingTpls.length,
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
        activePlanFreqs: new Set<PmFrequency>(),
      });
    }

    return result;
  }, [
    assets,
    plans,
    templates,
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
  const [lokasiFilter, setLokasiFilter] = useState('Semua Lokasi');
  const [onlyWithChecklist, setOnlyWithChecklist] = useState(false);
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
      if (lokasiFilter !== 'Semua Lokasi' && g.lokasi !== lokasiFilter) return false;
      if (onlyWithChecklist && g.totalItems === 0) return false;
      if (!q) return true;
      return (
        g.machineName.toLowerCase().includes(q) ||
        g.assetCode.toLowerCase().includes(q) ||
        g.lokasi.toLowerCase().includes(q) ||
        g.mesinKunci.toLowerCase().includes(q)
      );
    });
  }, [machineGroups, lokasiFilter, onlyWithChecklist, machineSearch]);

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

  // Modal Salin dari Mesin / Frekuensi Lain
  const [copyModalOpen, setCopyModalOpen] = useState(false);
  const [copySourceGroupKey, setCopySourceGroupKey] = useState('');
  const [copySourceFreq, setCopySourceFreq] = useState<PmFrequency>('Bulanan');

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

  const handleExecuteCopy = async () => {
    if (!canAdminManage || !activeGroup || !copySourceGroupKey) return;
    const srcGroup = machineGroups.find((g) => g.key === copySourceGroupKey);
    if (!srcGroup) return;
    try {
      const res = await copyTpl.mutateAsync({
        source_asset_id: srcGroup.assetId,
        source_mesin_kunci: srcGroup.mesinKunci,
        source_frekuensi: copySourceFreq,
        target_asset_id: activeGroup.assetId,
        target_mesin_kunci: activeGroup.mesinKunci,
        target_frekuensi: activeFreq,
      });
      setCopyModalOpen(false);
      showRealtimeToast(
        res.copied_count > 0
          ? `${res.copied_count} item checklist berhasil disalin ke ${activeGroup.machineName} (${activeFreq}).`
          : 'Tidak ditemukan item aktif pada sumber yang dipilih.',
        res.copied_count > 0 ? 'info' : 'warning',
        3500
      );
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Gagal menyalin item checklist.');
    }
  };

  if (!canAdminManage) {
    return (
      <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] p-6 text-center space-y-2">
        <FlaticonIcon name="lock" variant="sr" size="xl" className="text-[#E8C670] mx-auto" />
        <h3 className="text-sm font-semibold text-[#F8FAFC]">
          Pengaturan Master Item Checklist Khusus Admin &amp; Super Admin
        </h3>
        <p className="text-xs text-[#A1A1AA]">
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
          <div className="xl:col-span-4 bg-[#0E1117] rounded-2xl border border-white/[0.08] p-3.5 space-y-3 shadow-[var(--shadow-luxury-card)]">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-[#F8FAFC]">Pilih Mesin / Aset</h3>
                <p className="text-[11px] text-[#71717A]">
                  {filteredMachines.length} mesin ditampilkan
                </p>
              </div>
              <label className="inline-flex items-center gap-1.5 text-[11px] text-[#A1A1AA] cursor-pointer">
                <input
                  type="checkbox"
                  checked={onlyWithChecklist}
                  onChange={(e) => setOnlyWithChecklist(e.target.checked)}
                  className="accent-[#D4AF37]"
                />
                <span>Sudah ada item</span>
              </label>
            </div>

            <div className="space-y-2">
              <InstantSearchInput
                value={machineSearch}
                onChange={setMachineSearch}
                placeholder="Cari nama mesin atau kode aset..."
                className="w-full"
              />
              <select
                value={lokasiFilter}
                onChange={(e) => setLokasiFilter(e.target.value)}
                className="luxury-input w-full px-3 py-1.5 rounded-xl text-xs"
              >
                <option value="Semua Lokasi">Semua Lokasi</option>
                <option value="Mesin LBI 1">Mesin LBI 1</option>
                <option value="Mesin LBI 2">Mesin LBI 2</option>
                <option value="Fac & Utl LBI 1">Fac &amp; Utl LBI 1</option>
                <option value="Fac & Utl LBI 2">Fac &amp; Utl LBI 2</option>
              </select>
            </div>

            <div className="max-h-[58vh] overflow-y-auto space-y-1.5 pr-1 lenis-scroller">
              {filteredMachines.length === 0 ? (
                <p className="text-xs text-[#71717A] text-center py-6">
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
                          ? 'bg-[#D4AF37]/14 border-[#D4AF37]/45 text-[#F8FAFC]'
                          : 'bg-[#141821] border-white/[0.06] text-[#CBD5E1] hover:border-white/[0.16]'
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className="text-xs font-semibold truncate text-[#F8FAFC]">
                          {g.machineName}
                        </p>
                        <p className="text-[10px] text-[#71717A] truncate font-mono">
                          {g.lokasi} · {g.assetCode}
                        </p>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-semibold tabular-nums shrink-0 ${
                          g.totalItems > 0
                            ? 'bg-[#D4AF37]/20 text-[#F3DC99] border border-[#D4AF37]/35'
                            : 'bg-[#0B0D12] text-[#71717A] border border-white/[0.06]'
                        }`}
                      >
                        {g.totalItems} item
                      </span>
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
          } bg-[#0E1117] rounded-2xl border border-white/[0.08] p-4 space-y-4 shadow-[var(--shadow-luxury-card)]`}
        >
          {!activeGroup ? (
            <div className="py-10 text-center text-xs text-[#71717A]">
              Pilih salah satu Mesin / Aset untuk mengelola Master Item Checklist PM.
            </div>
          ) : (
            <>
              {/* Header Mesin Terpilih & Kontrol Global Wajib Foto */}
              <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-white/[0.08]">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-semibold text-[#E8C670] inline-flex items-center gap-1.5">
                      <FlaticonIcon name="settings-sliders" variant="sr" size="xs" />
                      Master Checklist Mesin
                    </span>
                    <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-[#141821] border border-white/[0.08] text-[#CBD5E1]">
                      {activeGroup.assetCode}
                    </span>
                    <span className="text-[11px] text-[#A1A1AA]">{activeGroup.lokasi}</span>
                  </div>
                  <h3 className="text-base font-semibold text-[#F8FAFC] leading-snug">
                    {activeGroup.machineName}
                  </h3>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <TactileButton
                    variant="obsidian"
                    onClick={() => {
                      const fallbackSrc =
                        machineGroups.find((g) => g.totalItems > 0)?.key || activeGroup.key;
                      setCopySourceGroupKey(fallbackSrc);
                      setCopySourceFreq(activeFreq);
                      setCopyModalOpen(true);
                    }}
                    icon="copy"
                    className="px-3 py-1.5 text-xs"
                  >
                    Salin dari Jadwal Lain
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

              {/* Filter Tab Frekuensi Jadwal */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-[#A1A1AA]">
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
                            ? 'bg-[#D4AF37]/18 border-[#D4AF37]/50 text-[#F3DC99] font-semibold'
                            : 'bg-[#141821] border-white/[0.08] text-[#A1A1AA] hover:text-[#F8FAFC] hover:border-white/[0.18]'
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
                              ? 'bg-[#D4AF37]/25 text-[#F3DC99]'
                              : count > 0
                                ? 'bg-white/[0.08] text-[#E4E4E7]'
                                : 'bg-[#0B0D12] text-[#71717A]'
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
              <div className="bg-[#141821] rounded-xl border border-white/[0.08] p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <FlaticonIcon name="camera" variant="sr" size="xs" className="text-[#E8C670]" />
                    <span className="font-semibold text-[#F8FAFC]">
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
                  <p className="text-[11px] text-[#A1A1AA]">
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
                          ? 'bg-emerald-500/14 border-emerald-500/40 text-emerald-300'
                          : 'bg-amber-500/14 border-amber-500/40 text-amber-200'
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
                          ? 'bg-emerald-500/14 border-emerald-500/40 text-emerald-300'
                          : 'bg-amber-500/14 border-amber-500/40 text-amber-200'
                      }`}
                    >
                      <span>Jadwal {activeFreq}: {photoPolicy.planWajibFoto ? 'ON' : 'OFF'}</span>
                    </button>
                  )}

                  {currentItems.length > 0 && (
                    <div className="inline-flex items-center rounded-lg bg-[#0B0D12] border border-white/[0.08] p-0.5 text-[11px]">
                      <button
                        type="button"
                        disabled={setPhotoPolicy.isPending}
                        onClick={() => void handleBulkItemsPhoto(true)}
                        className="px-2 py-1 rounded text-[#6EE7B7] hover:bg-white/[0.05] cursor-pointer font-medium"
                        title="Aktifkan wajib foto pada seluruh item di frekuensi ini"
                      >
                        Semua Item ON
                      </button>
                      <button
                        type="button"
                        disabled={setPhotoPolicy.isPending}
                        onClick={() => void handleBulkItemsPhoto(false)}
                        className="px-2 py-1 rounded text-[#FCD34D] hover:bg-white/[0.05] cursor-pointer font-medium"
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
                  <span className="font-semibold text-[#F8FAFC]">
                    Daftar Item Checklist · Frekuensi {activeFreq} ({currentItems.length} Item)
                  </span>
                  {currentItems.length > 1 && (
                    <span className="text-[11px] text-[#71717A]">
                      Seret baris <strong className="text-[#E8C670] font-mono">⋮⋮</strong> atau klik ▲ / ▼ untuk mengurutkan
                    </span>
                  )}
                </div>

                {currentItems.length === 0 ? (
                  <div className="bg-[#141821] rounded-xl border border-dashed border-white/[0.12] p-8 text-center space-y-2.5">
                    <p className="text-xs font-medium text-[#E4E4E7]">
                      Belum ada master item checklist khusus untuk frekuensi{' '}
                      <strong className="text-[#F3DC99]">{activeFreq}</strong> pada mesin ini.
                    </p>
                    <p className="text-[11px] text-[#71717A]">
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
                          className={`bg-[#141821] rounded-xl border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                            isDragOver
                              ? 'border-[#D4AF37] bg-[#D4AF37]/10'
                              : 'border-white/[0.08] hover:border-white/[0.16]'
                          }`}
                        >
                          <div className="flex items-start gap-2.5 min-w-0 flex-1">
                            {/* Drag Handle & Nomor Urut */}
                            <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
                              <span
                                title="Seret untuk mengubah urutan"
                                className="text-[#71717A] hover:text-[#E8C670] cursor-grab active:cursor-grabbing font-mono text-sm select-none px-1"
                              >
                                ⋮⋮
                              </span>
                              <span className="w-7 h-7 rounded-lg bg-[#0B0D12] border border-[#D4AF37]/35 text-[#F3DC99] font-mono text-xs font-semibold tabular-nums flex items-center justify-center">
                                {idx + 1}
                              </span>
                            </div>

                            {/* Detail Item Cek & Parameter Standar */}
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-xs font-semibold text-[#F8FAFC]">
                                  {tpl.pertanyaan}
                                </span>
                                <span className="font-mono text-[10px] text-[#71717A]">
                                  ({tpl.kode})
                                </span>
                              </div>
                              <p className="text-[11px] text-[#A1A1AA]">
                                <span className="text-[#71717A]">Standar / Kriteria OK:</span>{' '}
                                <span className="text-[#E4E4E7]">
                                  {tpl.parameter_standar || 'Kondisi baik & berfungsi normal'}
                                </span>
                              </p>
                              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                <span className="px-2 py-0.5 rounded-md bg-[#0B0D12] border border-white/[0.08] text-[10px] font-medium text-[#CBD5E1]">
                                  Input: {PM_INPUT_TYPE_LABELS[tpl.tipe] || tpl.tipe}
                                  {tpl.satuan ? ` (${tpl.satuan})` : ''}
                                </span>
                                <span className="px-2 py-0.5 rounded-md bg-[#0B0D12] border border-[#D4AF37]/25 text-[10px] font-medium text-[#E8C670]">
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
                                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                                  : 'bg-[#0B0D12] border-white/[0.1] text-[#A1A1AA]'
                              }`}
                            >
                              <FlaticonIcon name="camera" size="xs" />
                              <span>
                                Foto: {tpl.wajib_foto ? 'Wajib' : 'Opsional'}
                                {!photoPolicy.globalWajibFoto && tpl.wajib_foto ? ' (Global OFF)' : ''}
                              </span>
                            </button>

                            <div className="inline-flex items-center rounded-lg bg-[#0B0D12] border border-white/[0.08]">
                              <button
                                type="button"
                                disabled={idx === 0 || reorderTpl.isPending}
                                onClick={() => void handleMoveUpDown(idx, -1)}
                                title="Geser Naik"
                                className="p-1.5 text-[#A1A1AA] hover:text-[#F8FAFC] disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                              >
                                <FlaticonIcon name="angle-small-up" size="sm" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === currentItems.length - 1 || reorderTpl.isPending}
                                onClick={() => void handleMoveUpDown(idx, 1)}
                                title="Geser Turun"
                                className="p-1.5 text-[#A1A1AA] hover:text-[#F8FAFC] disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed border-l border-white/[0.06]"
                              >
                                <FlaticonIcon name="angle-small-down" size="sm" />
                              </button>
                            </div>

                            <button
                              type="button"
                              onClick={() => openEditModal(tpl)}
                              title="Edit Item"
                              className="p-1.5 rounded-lg bg-[#0B0D12] border border-white/[0.08] text-[#E4E4E7] hover:border-[#D4AF37]/45 cursor-pointer"
                            >
                              <FlaticonIcon name="edit" size="xs" />
                            </button>

                            <button
                              type="button"
                              onClick={() => void handleDeleteItem(tpl)}
                              disabled={deleteTpl.isPending}
                              title="Hapus Item"
                              className="p-1.5 rounded-lg bg-rose-500/10 border border-rose-500/25 text-rose-300 hover:bg-rose-500/20 cursor-pointer"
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
          <div className="bg-[#141821] rounded-xl border border-white/[0.08] px-3 py-2 text-[11px] text-[#A1A1AA]">
            Mesin / Aset:{' '}
            <strong className="text-[#F8FAFC]">{activeGroup?.machineName || '-'}</strong> (
            {activeGroup?.lokasi || '-'})
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-[#A1A1AA] mb-1">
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
              <label className="block text-[11px] font-semibold text-[#A1A1AA] mb-1">
                2. Frekuensi Jadwal *
              </label>
              <select
                value={itemForm.frekuensi}
                onChange={(e) =>
                  setItemForm((s) => ({ ...s, frekuensi: e.target.value as PmFrequency }))
                }
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              >
                {STANDARD_PM_FREQUENCIES.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-[#A1A1AA] mb-1">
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
            <label className="block text-[11px] font-semibold text-[#A1A1AA] mb-1">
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
              <label className="block text-[11px] font-semibold text-[#A1A1AA] mb-1">
                5. Tipe Input Aktual *
              </label>
              <select
                value={itemForm.tipe}
                onChange={(e) =>
                  setItemForm((s) => ({
                    ...s,
                    tipe: e.target.value as PmChecklistInputType,
                  }))
                }
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              >
                <option value="ok_ng">Pilihan OK / NG</option>
                <option value="ok_ng_nilai">Pilihan OK / NG + Nilai Ukur</option>
                <option value="angka">Angka Bebas / Nilai Ukur</option>
                <option value="teks">Teks Bebas</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[#A1A1AA] mb-1">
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

          <label className="bg-[#141821] rounded-xl border border-white/[0.08] p-3 flex items-center justify-between gap-3 cursor-pointer">
            <div className="space-y-0.5">
              <span className="text-xs font-semibold text-[#F8FAFC] block">
                6. Pengaturan Wajib Foto (Teknisi)
              </span>
              <span className="text-[11px] text-[#A1A1AA] block">
                Default ON. Jika ON, Teknisi wajib melampirkan foto pada poin pemeriksaan ini.
              </span>
            </div>
            <input
              type="checkbox"
              checked={itemForm.wajib_foto}
              onChange={(e) => setItemForm((s) => ({ ...s, wajib_foto: e.target.checked }))}
              className="w-4 h-4 accent-[#D4AF37] cursor-pointer shrink-0"
            />
          </label>
        </form>
      </DraggableModal>

      {/* Modal Salin Item Checklist dari Mesin / Frekuensi Lain */}
      <DraggableModal
        open={copyModalOpen}
        onClose={() => setCopyModalOpen(false)}
        title="Salin Item Checklist dari Mesin / Frekuensi Lain"
        icon="copy"
        size="md"
        footer={
          <>
            <TactileButton
              variant="secondary"
              onClick={() => setCopyModalOpen(false)}
              className="px-4 py-2 text-xs"
            >
              Batal
            </TactileButton>
            <TactileButton
              variant="gold"
              disabled={copyTpl.isPending || !copySourceGroupKey}
              onClick={() => void handleExecuteCopy()}
              icon="copy"
              className="px-4 py-2 text-xs"
            >
              {copyTpl.isPending ? 'Menyalin...' : `Salin ke ${activeFreq}`}
            </TactileButton>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <p className="text-[#A1A1AA]">
            Menyalin seluruh item aktif dari sumber di bawah ke{' '}
            <strong className="text-[#F8FAFC]">{activeGroup?.machineName}</strong> pada frekuensi{' '}
            <strong className="text-[#F3DC99]">{activeFreq}</strong>.
          </p>
          <div>
            <label className="block text-[11px] font-semibold text-[#A1A1AA] mb-1">
              Sumber Mesin / Aset
            </label>
            <select
              value={copySourceGroupKey}
              onChange={(e) => setCopySourceGroupKey(e.target.value)}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            >
              {machineGroups
                .filter((g) => g.totalItems > 0)
                .map((g) => (
                  <option key={g.key} value={g.key}>
                    {g.machineName} ({g.lokasi}) — {g.totalItems} item
                  </option>
                ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-[#A1A1AA] mb-1">
              Sumber Frekuensi
            </label>
            <select
              value={copySourceFreq}
              onChange={(e) => setCopySourceFreq(e.target.value as PmFrequency)}
              className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
            >
              {STANDARD_PM_FREQUENCIES.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </div>
        </div>
      </DraggableModal>
    </div>
  );
};
