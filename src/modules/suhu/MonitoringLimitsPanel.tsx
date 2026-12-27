import React, { useMemo, useState } from 'react';
import {
  checkMonitoringItemHistory,
  MonitoringAreaZone,
  MonitoringItem,
  MonitoringItemHistoryCheck,
  MonitoringJenisShift,
  MonitoringTipeInput,
  useCreateMonitoringItem,
  useMonitoringReportGroups,
  useReorderMonitoringItemsScoped,
  useSaveMonitoringItem,
} from '../../hooks/useMonitoringQueries';
import { canManageSpecialConfig, isAdminOrSuper } from '../../lib/rbac';
import { useTabStore } from '../../stores/useTabStore';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import { MonitoringWaSettingsModal } from './MonitoringWaSettingsModal';
import { MonitoringDeleteMergeModal } from './MonitoringDeleteMergeModal';
import { MonitoringReportGroupsModal } from './MonitoringReportGroupsModal';

interface MonitoringLimitsPanelProps {
  items: MonitoringItem[];
}

type CategoryFilter = 'all' | 'suhu' | 'sebagian' | 'penuh';
type ZoneFilter = 'all' | MonitoringAreaZone;
type NameSortMode = 'order' | 'az' | 'za';
type ItemCategoryPreset = 'suhu' | 'energi_sebagian' | 'energi_penuh';

function itemToCategoryPreset(it: Pick<MonitoringItem, 'category' | 'jenis_shift'>): ItemCategoryPreset {
  if (it.category === 'suhu') return 'suhu';
  return it.jenis_shift === 'penuh' ? 'energi_penuh' : 'energi_sebagian';
}

function itemMatchesScope(it: MonitoringItem, scope: CategoryFilter): boolean {
  if (scope === 'all') return true;
  if (scope === 'suhu') return it.category === 'suhu';
  if (scope === 'sebagian') return it.category === 'energi' && it.jenis_shift === 'sebagian';
  return it.category === 'energi' && it.jenis_shift === 'penuh';
}

export const MonitoringLimitsPanel: React.FC<MonitoringLimitsPanelProps> = ({ items }) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const isSuperAdmin = canManageSpecialConfig(currentUser?.role);
  const isAdminLevel = isAdminOrSuper(currentUser?.role);

  const saveItem = useSaveMonitoringItem();
  const createItem = useCreateMonitoringItem();
  const reorderScoped = useReorderMonitoringItemsScoped();
  const { data: reportGroups = [] } = useMonitoringReportGroups();

  const [editedById, setEditedById] = useState<Record<string, Partial<MonitoringItem>>>({});
  const [codeDraftById, setCodeDraftById] = useState<Record<string, string>>({});
  const [editingCodeId, setEditingCodeId] = useState<string | null>(null);
  const [customGroupInputById, setCustomGroupInputById] = useState<Record<string, boolean>>({});

  // Urutan independen per tab (`all` = report_order, `suhu`/`sebagian`/`penuh` = input_order)
  const [customOrderByScope, setCustomOrderByScope] = useState<
    Partial<Record<CategoryFilter, string[]>>
  >({});

  const [filterCat, setFilterCat] = useState<CategoryFilter>('all');
  const [filterZone, setFilterZone] = useState<ZoneFilter>('all');
  const [nameSort, setNameSort] = useState<NameSortMode>('order');
  const [search, setSearch] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Modal Pengaturan Notifikasi WA & Master Grup Laporan (Super Admin & Admin)
  const [waSettingsOpen, setWaSettingsOpen] = useState(false);
  const [reportGroupsOpen, setReportGroupsOpen] = useState(false);

  // Modal Hapus / Merge Riwayat / Arsip Titik (Super Admin & Admin)
  const [checkingDeleteId, setCheckingDeleteId] = useState<string | null>(null);
  const [deleteSourceItem, setDeleteSourceItem] = useState<MonitoringItem | null>(null);
  const [deleteHistoryInfo, setDeleteHistoryInfo] =
    useState<MonitoringItemHistoryCheck | null>(null);

  // Modal + Tambah Item Baru
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCode, setNewCode] = useState('');
  const [newZone, setNewZone] = useState<MonitoringAreaZone>('Area Dalam');
  const [newGroup, setNewGroup] = useState('');
  const [newGroupIsCustom, setNewGroupIsCustom] = useState(false);
  const [newCatPreset, setNewCatPreset] = useState<ItemCategoryPreset>('suhu');
  const [newUnit, setNewUnit] = useState('°C');
  const [newMin, setNewMin] = useState('');
  const [newMax, setNewMax] = useState('');
  const [newMargin, setNewMargin] = useState('0');
  const [newTipeInput, setNewTipeInput] = useState<MonitoringTipeInput>('angka');
  const [newOpsi, setNewOpsi] = useState('');
  const [newKumulatif, setNewKumulatif] = useState(false);
  const [newIsActive, setNewIsActive] = useState(true);
  const [addError, setAddError] = useState<string | null>(null);

  const masterGroupNames = useMemo(() => {
    const set = new Set<string>();
    reportGroups.forEach((g) => {
      if (g.name?.trim()) set.add(g.name.trim());
    });
    items.forEach((it) => {
      if (it.group_name?.trim()) set.add(it.group_name.trim());
    });
    if (set.size === 0) {
      set.add('Area Dalam');
      set.add('Area Luar');
    }
    return Array.from(set);
  }, [reportGroups, items]);

  const activeCustomOrder = customOrderByScope[filterCat] || null;
  const orderDirty = Boolean(activeCustomOrder);

  // Daftar item untuk scope tab aktif, terurut sesuai `report_order` (tab Semua) atau `input_order` (tab kategori)
  const scopedItems = useMemo(() => {
    const baseList = items
      .filter((it) => itemMatchesScope(it, filterCat))
      .map((it) => ({
        ...it,
        ...(editedById[it.id] || {}),
      }));

    const sortedBase = [...baseList].sort((a, b) => {
      if (filterCat === 'all') {
        const ra = a.report_order ?? a.sort_order ?? 0;
        const rb = b.report_order ?? b.sort_order ?? 0;
        if (ra !== rb) return ra - rb;
        return a.name.localeCompare(b.name, 'id');
      }
      const ia = a.input_order ?? 0;
      const ib = b.input_order ?? 0;
      if (ia !== ib) return ia - ib;
      return a.name.localeCompare(b.name, 'id');
    });

    const byId = new Map(sortedBase.map((it) => [it.id, it]));
    const orderedIds = activeCustomOrder
      ? activeCustomOrder
          .filter((id) => byId.has(id))
          .concat(sortedBase.map((i) => i.id).filter((id) => !activeCustomOrder.includes(id)))
      : sortedBase.map((i) => i.id);

    return orderedIds.map((id, idx) => {
      const base = byId.get(id)!;
      if (filterCat === 'all') {
        return {
          ...base,
          report_order: activeCustomOrder ? idx + 1 : base.report_order,
          displayOrder: activeCustomOrder ? idx + 1 : base.report_order,
        };
      }
      // Di tab kategori (`Suhu`, `Energi Rutin`, `Energi Shift 3`), nomor urut selalu lokal 1..N
      return {
        ...base,
        input_order: activeCustomOrder ? idx + 1 : idx + 1,
        displayOrder: idx + 1,
      };
    });
  }, [items, editedById, filterCat, activeCustomOrder]);

  const categoryCounts = useMemo(() => {
    const allMerged = items.map((it) => ({ ...it, ...(editedById[it.id] || {}) }));
    const makeStat = (list: MonitoringItem[]) => ({
      total: list.length,
      luar: list.filter((x) => x.area_zone === 'Area Luar').length,
      dalam: list.filter((x) => x.area_zone === 'Area Dalam').length,
    });
    return {
      all: makeStat(allMerged),
      suhu: makeStat(allMerged.filter((x) => x.category === 'suhu')),
      sebagian: makeStat(
        allMerged.filter((x) => x.category === 'energi' && x.jenis_shift === 'sebagian')
      ),
      penuh: makeStat(
        allMerged.filter((x) => x.category === 'energi' && x.jenis_shift === 'penuh')
      ),
    };
  }, [items, editedById]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = scopedItems.filter((it) => {
      if (filterZone !== 'all' && it.area_zone !== filterZone) {
        return false;
      }
      if (q) {
        return (
          it.name.toLowerCase().includes(q) ||
          it.code.toLowerCase().includes(q) ||
          it.group_name.toLowerCase().includes(q) ||
          it.area_zone.toLowerCase().includes(q)
        );
      }
      return true;
    });

    if (nameSort === 'az') {
      return [...list].sort((a, b) => a.name.localeCompare(b.name, 'id'));
    }
    if (nameSort === 'za') {
      return [...list].sort((a, b) => b.name.localeCompare(a.name, 'id'));
    }
    return list;
  }, [scopedItems, filterZone, search, nameSort]);

  const updateDraft = (id: string, patch: Partial<MonitoringItem>) => {
    setEditedById((prev) => ({
      ...prev,
      [id]: { ...(prev[id] || {}), ...patch },
    }));
  };

  const handleRowCategoryPresetChange = (item: MonitoringItem, preset: ItemCategoryPreset) => {
    if (preset === 'suhu') {
      updateDraft(item.id, { category: 'suhu', jenis_shift: 'sebagian' });
    } else if (preset === 'energi_sebagian') {
      updateDraft(item.id, {
        category: 'energi',
        jenis_shift: 'sebagian',
        area_zone: item.category === 'suhu' ? 'Area Luar' : item.area_zone,
      });
    } else {
      updateDraft(item.id, {
        category: 'energi',
        jenis_shift: 'penuh',
        area_zone: item.category === 'suhu' ? 'Area Luar' : item.area_zone,
      });
    }
  };

  const moveItemByDelta = (itemId: string, delta: -1 | 1) => {
    if (nameSort !== 'order') setNameSort('order');
    const visibleIdx = filteredItems.findIndex((x) => x.id === itemId);
    const targetVisibleIdx = visibleIdx + delta;
    if (visibleIdx < 0 || targetVisibleIdx < 0 || targetVisibleIdx >= filteredItems.length) return;

    const targetId = filteredItems[targetVisibleIdx].id;
    const nextIds = scopedItems.map((x) => x.id);
    const a = nextIds.indexOf(itemId);
    const b = nextIds.indexOf(targetId);
    if (a < 0 || b < 0) return;
    [nextIds[a], nextIds[b]] = [nextIds[b], nextIds[a]];
    setCustomOrderByScope((prev) => ({ ...prev, [filterCat]: nextIds }));
  };

  const handleDropOn = (targetId: string) => {
    if (!draggingId || draggingId === targetId) {
      setDraggingId(null);
      setDragOverId(null);
      return;
    }

    if (nameSort !== 'order') setNameSort('order');
    const nextIds = scopedItems.map((x) => x.id);
    const fromIdx = nextIds.indexOf(draggingId);
    const toIdx = nextIds.indexOf(targetId);
    if (fromIdx >= 0 && toIdx >= 0) {
      const [moved] = nextIds.splice(fromIdx, 1);
      nextIds.splice(toIdx, 0, moved);
      setCustomOrderByScope((prev) => ({ ...prev, [filterCat]: nextIds }));
    }
    setDraggingId(null);
    setDragOverId(null);
  };

  const handleSaveOrder = async () => {
    if (!activeCustomOrder) return;
    setFeedback(null);
    try {
      await reorderScoped.mutateAsync({
        scope: filterCat,
        orderedIds: scopedItems.map((x) => x.id),
      });
      setCustomOrderByScope((prev) => {
        const next = { ...prev };
        delete next[filterCat];
        return next;
      });
      setFeedback(
        filterCat === 'all'
          ? 'Urutan Laporan WA & PDF (report_order) berhasil disimpan permanen.'
          : `Urutan pengisian teknisi (input_order) untuk tab ini berhasil disimpan tanpa mengubah tab lain maupun urutan Laporan WA/PDF.`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan urutan.';
      alert('Gagal menyimpan urutan: ' + msg);
    }
  };

  const handleSaveSingle = async (item: MonitoringItem) => {
    if (item.name.trim().length < 2) {
      alert('Nama Titik / Mesin wajib diisi minimal 2 karakter.');
      return;
    }
    if (item.group_name.trim().length < 2) {
      alert('Master Grup wajib diisi minimal 2 karakter.');
      return;
    }
    if (
      item.min_val !== null &&
      item.max_val !== null &&
      Number(item.min_val) >= Number(item.max_val)
    ) {
      alert(`Batas Min (${item.min_val}) harus lebih kecil dari Batas Max (${item.max_val}).`);
      return;
    }

    const draftCode = codeDraftById[item.id];
    setSavingId(item.id);
    setFeedback(null);
    try {
      await saveItem.mutateAsync({
        item,
        newCode: isSuperAdmin && draftCode ? draftCode : undefined,
        callerRole: currentUser?.role,
        editorUserId: currentUser?.id,
        editorUsername: currentUser?.username,
      });
      setEditedById((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      setCodeDraftById((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      setCustomGroupInputById((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      if (editingCodeId === item.id) setEditingCodeId(null);
      setFeedback(
        `Item "${item.name.trim()}" (${item.area_zone} · ${item.group_name.trim()}) berhasil disimpan & tersinkron real-time.`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan perubahan.';
      alert('Gagal memperbarui item monitoring: ' + msg);
    } finally {
      setSavingId(null);
    }
  };

  // Saat klik + Tambah Item, otomatis isi Kategori sesuai sub top bar yang sedang aktif
  const handleOpenAddModal = () => {
    setAddError(null);
    setNewName('');
    setNewCode('');

    const defaultPreset: ItemCategoryPreset =
      filterCat === 'sebagian'
        ? 'energi_sebagian'
        : filterCat === 'penuh'
        ? 'energi_penuh'
        : 'suhu';
    const defaultZone: MonitoringAreaZone =
      defaultPreset === 'suhu' ? 'Area Dalam' : 'Area Luar';

    setNewCatPreset(defaultPreset);
    setNewZone(defaultZone);
    setNewGroup(
      masterGroupNames.find((g) => g.toLowerCase() === defaultZone.toLowerCase()) ||
        masterGroupNames[0] ||
        defaultZone
    );
    setNewGroupIsCustom(false);
    setNewUnit(defaultPreset === 'suhu' ? '°C' : 'kWh');
    setNewMin('');
    setNewMax('');
    setNewMargin('0');
    setNewTipeInput('angka');
    setNewOpsi('');
    setNewKumulatif(defaultPreset === 'energi_penuh');
    setNewIsActive(true);
    setAddModalOpen(true);
  };

  const handleCreateNewItem = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddError(null);

    const trimmedName = newName.trim();
    const trimmedGroup = newGroup.trim() || newZone;
    const derivedCode = (
      newCode.trim() ||
      trimmedName
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
    ).slice(0, 32);

    if (trimmedName.length < 2) {
      setAddError('Nama Titik wajib diisi minimal 2 karakter.');
      return;
    }
    if (derivedCode.length < 2) {
      setAddError('Kode Sistem / ID unik wajib diisi minimal 2 karakter.');
      return;
    }

    const parsedMin = newMin.trim() === '' ? null : Number(newMin);
    const parsedMax = newMax.trim() === '' ? null : Number(newMax);
    if (parsedMin !== null && !Number.isFinite(parsedMin)) {
      setAddError('Nilai Batas Min tidak valid.');
      return;
    }
    if (parsedMax !== null && !Number.isFinite(parsedMax)) {
      setAddError('Nilai Batas Max tidak valid.');
      return;
    }
    if (parsedMin !== null && parsedMax !== null && parsedMin >= parsedMax) {
      setAddError('Batas Min harus lebih kecil dari Batas Max.');
      return;
    }

    const resolvedCategory: 'suhu' | 'energi' = newCatPreset === 'suhu' ? 'suhu' : 'energi';
    const resolvedShift: MonitoringJenisShift =
      newCatPreset === 'energi_penuh' ? 'penuh' : 'sebagian';

    try {
      const created = await createItem.mutateAsync({
        code: derivedCode,
        name: trimmedName,
        group_name: trimmedGroup,
        category: resolvedCategory,
        area_zone: newZone,
        unit: newUnit.trim(),
        min_val: newTipeInput === 'angka' ? parsedMin : null,
        max_val: newTipeInput === 'angka' ? parsedMax : null,
        margin: Number(newMargin) || 0,
        tipe_input: newTipeInput,
        opsi: newTipeInput === 'angka' ? '' : newOpsi.trim(),
        desimal: newTipeInput === 'angka' ? 1 : 0,
        kumulatif: resolvedCategory === 'energi' && newKumulatif,
        jenis_shift: resolvedShift,
        is_active: newIsActive,
        callerRole: currentUser?.role,
      });

      // Jika admin punya draft urutan lokal di tab aktif, append ID baru ke paling bawah agar langsung tampil
      setCustomOrderByScope((prev) => {
        const next = { ...prev };
        delete next[filterCat];
        delete next['all'];
        return next;
      });
      setAddModalOpen(false);
      setFeedback(
        `Titik baru "${created.name}" (${created.area_zone}) berhasil ditambahkan di baris paling bawah & langsung aktif di Form Input, WA, serta PDF.`
      );
    } catch (err: unknown) {
      setAddError(err instanceof Error ? err.message : 'Gagal menambahkan item baru.');
    }
  };

  const handleRequestDelete = async (item: MonitoringItem) => {
    if (!isAdminLevel || checkingDeleteId) return;
    setCheckingDeleteId(item.id);
    setFeedback(null);
    try {
      const info = await checkMonitoringItemHistory(item.id);
      setDeleteSourceItem(item);
      setDeleteHistoryInfo(info);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal memeriksa riwayat titik.';
      alert(msg);
    } finally {
      setCheckingDeleteId(null);
    }
  };

  if (!isAdminLevel) {
    return (
      <div className="p-6 rounded-2xl bg-white dark:bg-[#152033] border border-red-500/35 text-xs text-red-700 dark:text-red-300">
        Akses ditolak: hanya Super Admin dan Admin yang dapat mengakses Setting Suhu &amp; Energi.
      </div>
    );
  }

  return (
    <div className="w-full space-y-4 pb-12">
      {/* Header + Tombol Aksi Kanan Atas */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <StatusBadge tone="waspada" label="Super Admin & Admin" icon="shield-check" />
          </div>
          <h2 className="text-xl font-bold text-[#0f172a] dark:text-[#f8fafc]">Setting Suhu &amp; Energi</h2>
          <p className="text-xs text-[#475569] dark:text-slate-400">
            Pisahkan <strong className="text-slate-700 dark:text-slate-200">Urutan Pengisian Teknisi</strong> (di tab
            Suhu / Energi Rutin / Energi Shift 3) dari{' '}
            <strong className="text-amber-800 dark:text-amber-300">Urutan Laporan WA &amp; PDF</strong> (di tab Semua
            &amp; Master Grup).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <TactileButton
            variant="obsidian"
            icon="layers"
            iconSize="sm"
            onClick={() => setReportGroupsOpen(true)}
            className="px-3.5 py-2 text-xs font-semibold"
          >
            Atur Urutan Grup Laporan (WA &amp; PDF)
          </TactileButton>

          <TactileButton
            variant="obsidian"
            icon="bell"
            iconSize="sm"
            onClick={() => setWaSettingsOpen(true)}
            className="px-3.5 py-2 text-xs font-semibold"
          >
            Pengaturan Notifikasi WA
          </TactileButton>

          <TactileButton
            variant={orderDirty ? 'gold' : 'secondary'}
            icon="apps-sort"
            iconVariant="sr"
            iconSize="sm"
            disabled={!orderDirty || reorderScoped.isPending}
            onClick={handleSaveOrder}
            className="px-4 py-2 text-xs font-bold"
          >
            {reorderScoped.isPending
              ? 'Menyimpan Urutan...'
              : orderDirty
              ? filterCat === 'all'
                ? 'Simpan Urutan WA/PDF'
                : 'Simpan Urutan Input'
              : 'Urutan Tersimpan'}
          </TactileButton>

          <TactileButton
            variant="gold"
            icon="plus"
            iconSize="sm"
            onClick={handleOpenAddModal}
            className="px-4 py-2 text-xs font-bold"
          >
            + Tambah Item
          </TactileButton>
        </div>
      </div>

      {/* Info Mode Urutan Aktif */}
      <div className="px-4 py-3 rounded-2xl bg-white dark:bg-[#152033] border border-sky-500/25 text-xs text-slate-700 dark:text-slate-300 flex items-start gap-2.5">
        <FlaticonIcon name="info" variant="sr" size="sm" className="text-sky-700 dark:text-sky-400 shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          {filterCat === 'all' ? (
            <>
              <strong className="text-amber-800 dark:text-amber-300">Tab Semua (Urutan Master Laporan WA &amp; PDF):</strong>{' '}
              Menampilkan urutan global <code className="font-mono">report_order</code> untuk output
              WhatsApp &amp; PDF. Mengubah urutan di sini tidak memengaruhi urutan pengisian
              teknisi.
            </>
          ) : (
            <>
              <strong className="text-emerald-700 dark:text-emerald-300">
                Tab{' '}
                {filterCat === 'suhu'
                  ? 'Suhu'
                  : filterCat === 'sebagian'
                  ? 'Energi Rutin'
                  : 'Energi Shift 3'}{' '}
                (Urutan Pengisian Teknisi):
              </strong>{' '}
              Nomor urut lokal <code className="font-mono">1..N</code> (<code className="font-mono">input_order</code>)
              khusus untuk form pengisian teknisi pada kategori ini, independen dari tab lain dan
              dari urutan Laporan WA/PDF.
            </>
          )}
        </p>
      </div>

      {orderDirty && (
        <div className="px-4 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-500/15 border border-amber-500/35 text-xs text-amber-800 dark:text-amber-300 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-semibold">
            <FlaticonIcon name="triangle-warning" variant="sr" size="md" />
            <span>
              {filterCat === 'all'
                ? 'Urutan Laporan WA/PDF telah diubah. Klik "Simpan Urutan WA/PDF" untuk menyimpan.'
                : 'Urutan pengisian teknisi pada tab ini telah diubah. Klik "Simpan Urutan Input" untuk menyimpan.'}
            </span>
          </div>
        </div>
      )}

      {feedback && (
        <div className="px-4 py-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-500/35 text-xs text-emerald-700 dark:text-emerald-300 font-medium flex items-center gap-2">
          <FlaticonIcon name="check-circle" variant="sr" size="md" />
          <span>{feedback}</span>
        </div>
      )}

      {/* Sub-Tab Kategori + Badge Counter Area Luar vs Area Dalam */}
      <div className="bg-white dark:bg-[#152033] p-3 rounded-2xl border border-slate-200 dark:border-slate-700/60 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            {(
              [
                { key: 'all', label: 'Semua', stat: categoryCounts.all },
                { key: 'suhu', label: 'Suhu', stat: categoryCounts.suhu },
                { key: 'sebagian', label: 'Energi Rutin', stat: categoryCounts.sebagian },
                { key: 'penuh', label: 'Energi Shift 3', stat: categoryCounts.penuh },
              ] as const
            ).map((f) => {
              const active = filterCat === f.key;
              return (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setFilterCat(f.key)}
                  className={`luxury-tactile px-3 py-2 rounded-xl text-xs font-semibold border cursor-pointer flex items-center gap-2 ${
                    active
                      ? 'bg-amber-50 dark:bg-[#f59e0b]/15 text-amber-800 dark:text-amber-300 border-amber-400/60 dark:border-[#f59e0b]/40'
                      : 'bg-slate-100 dark:bg-[#1e293b] text-[#475569] dark:text-slate-400 border-slate-200 dark:border-slate-700/60 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                  }`}
                >
                  <span>
                    {f.label} ({f.stat.total})
                  </span>
                  <span className="inline-flex items-center gap-1 text-[10px] font-mono">
                    <span className="px-1.5 py-0.5 rounded bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-400/25">
                      Luar {f.stat.luar}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-400/25">
                      Dalam {f.stat.dalam}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          <div className="relative w-full sm:w-64">
            <FlaticonIcon
              name="search"
              size="sm"
              className="text-slate-500 dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama titik, grup, atau ID..."
              className="luxury-input w-full pl-9 pr-3 py-2 rounded-xl text-xs"
            />
          </div>
        </div>
      </div>

      {/* Tabel Setting Suhu & Energi */}
      <div className="bg-white dark:bg-[#152033] rounded-2xl border border-slate-200 dark:border-slate-700/60 overflow-x-auto shadow-[var(--shadow-luxury-card)]">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-100 dark:bg-[#1e293b] border-b border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 uppercase">
            <tr>
              <th className="py-3 px-3 w-24">
                {filterCat === 'all' ? 'No. Laporan' : 'No. Input'}
              </th>
              <th className="py-3 px-3 min-w-[230px]">
                <div className="flex items-center justify-between gap-2">
                  <span>NAMA TITIK / MESIN</span>
                  <button
                    type="button"
                    onClick={() =>
                      setNameSort((prev) =>
                        prev === 'order' ? 'az' : prev === 'az' ? 'za' : 'order'
                      )
                    }
                    title="Urutkan Nama Titik (Master / A-Z / Z-A)"
                    className={`px-2 py-0.5 rounded-md text-[10px] font-bold border normal-case cursor-pointer transition ${
                      nameSort !== 'order'
                        ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                        : 'bg-slate-50 dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-300 hover:border-amber-500/70 dark:hover:border-[#f59e0b]/55'
                    }`}
                  >
                    {nameSort === 'az'
                      ? 'Sort: A–Z'
                      : nameSort === 'za'
                      ? 'Sort: Z–A'
                      : 'Sort: Urutan'}
                  </button>
                </div>
              </th>
              <th className="py-3 px-3 min-w-[270px]">
                <div className="flex items-center justify-between gap-2">
                  <span>GRUP / AREA</span>
                  <SearchableSelect
                    value={filterZone}
                    onChange={(val) => setFilterZone(val as ZoneFilter)}
                    aria-label="Filter Zona Area"
                    className="luxury-input px-2 py-0.5 rounded-md text-[10px] font-bold normal-case text-amber-800 dark:text-amber-300"
                  >
                    <option value="all">Semua Zona</option>
                    <option value="Area Luar">Area Luar</option>
                    <option value="Area Dalam">Area Dalam</option>
                  </SearchableSelect>
                </div>
              </th>
              {filterCat === 'all' && <th className="py-3 px-3 text-center w-24">Urutan WA/PDF</th>}
              <th className="py-3 px-3">Min</th>
              <th className="py-3 px-3">Max</th>
              <th className="py-3 px-3">Margin (±)</th>
              <th className="py-3 px-3 text-center">AKTIF</th>
              <th className="py-3 px-3 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
            {filteredItems.map((it, idx) => {
              const isDragging = draggingId === it.id;
              const isDragTarget = dragOverId === it.id && draggingId !== it.id;
              const hasEdit = Boolean(editedById[it.id] || codeDraftById[it.id]);
              const isEditingCode = isSuperAdmin && editingCodeId === it.id;
              const effectiveCode = codeDraftById[it.id] ?? it.code;
              const catPreset = itemToCategoryPreset(it);
              const isCustomGroup = Boolean(customGroupInputById[it.id]);
              const groupInMaster = masterGroupNames.includes(it.group_name);

              return (
                <tr
                  key={it.id}
                  draggable
                  onDragStart={() => setDraggingId(it.id)}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (dragOverId !== it.id) setDragOverId(it.id);
                  }}
                  onDragLeave={() => {
                    if (dragOverId === it.id) setDragOverId(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    handleDropOn(it.id);
                  }}
                  onDragEnd={() => {
                    setDraggingId(null);
                    setDragOverId(null);
                  }}
                  className={`transition-[background-color,border-color,opacity] duration-150 ${
                    !it.is_active
                      ? 'opacity-65 bg-slate-100 dark:bg-[#090B0F]'
                      : isDragging
                      ? 'bg-amber-50 dark:bg-[#f59e0b]/15 opacity-80'
                      : isDragTarget
                      ? 'bg-slate-100 dark:bg-[#1e293b] border-t-2 border-amber-500 dark:border-[#f59e0b]'
                      : hasEdit
                      ? 'bg-[#D4AF37]/[0.04]'
                      : 'hover:bg-slate-100 dark:hover:bg-white/[0.08]'
                  }`}
                >
                  <td className="py-2.5 px-3 align-top">
                    <div className="flex items-center gap-1">
                      <span
                        title="Tarik untuk urutkan (Drag & Drop)"
                        className="cursor-grab active:cursor-grabbing text-slate-500 dark:text-slate-400 hover:text-amber-900 dark:hover:text-amber-200 p-1"
                      >
                        <FlaticonIcon name="menu-dots-vertical" size="sm" />
                      </span>
                      <span className="font-mono font-bold text-[11px] text-amber-800 dark:text-amber-300 w-6 text-center">
                        {it.displayOrder}
                      </span>
                      <div className="flex flex-col">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveItemByDelta(it.id, -1)}
                          title="Naikkan urutan"
                          className="luxury-tactile p-0.5 rounded text-[#475569] dark:text-slate-400 hover:text-amber-900 dark:hover:text-amber-200 disabled:opacity-25 cursor-pointer"
                        >
                          <FlaticonIcon name="angle-small-up" size="xs" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === filteredItems.length - 1}
                          onClick={() => moveItemByDelta(it.id, 1)}
                          title="Turunkan urutan"
                          className="luxury-tactile p-0.5 rounded text-[#475569] dark:text-slate-400 hover:text-amber-900 dark:hover:text-amber-200 disabled:opacity-25 cursor-pointer"
                        >
                          <FlaticonIcon name="angle-small-down" size="xs" />
                        </button>
                      </div>
                    </div>
                  </td>

                  {/* NAMA TITIK / MESIN + Kode Sistem */}
                  <td className="py-2.5 px-3 space-y-1.5 align-top">
                    <input
                      type="text"
                      value={it.name}
                      onChange={(e) => updateDraft(it.id, { name: e.target.value })}
                      aria-label={`Nama titik ${it.code}`}
                      className="luxury-input w-full px-2.5 py-1.5 rounded-lg font-semibold text-xs text-[#0f172a] dark:text-[#f8fafc]"
                    />
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      <span
                        className={`px-1.5 py-0.5 rounded font-semibold border ${
                          it.area_zone === 'Area Luar'
                            ? 'bg-sky-50 dark:bg-sky-500/15 border-sky-500/35 text-sky-700 dark:text-sky-300'
                            : 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/35 text-emerald-700 dark:text-emerald-300'
                        }`}
                      >
                        {it.area_zone}
                      </span>
                      <span className="text-slate-700 dark:text-slate-300">
                        {it.group_name}
                        {it.unit ? ` · ${it.unit}` : ''}
                      </span>
                      <span className="text-slate-300 dark:text-white/20">|</span>
                      {isEditingCode ? (
                        <div className="inline-flex items-center gap-1">
                          <span className="text-[#475569] dark:text-slate-400">ID:</span>
                          <input
                            type="text"
                            value={effectiveCode}
                            onChange={(e) =>
                              setCodeDraftById((prev) => ({
                                ...prev,
                                [it.id]: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''),
                              }))
                            }
                            className="luxury-input w-28 px-1.5 py-0.5 rounded font-mono text-[10px] text-amber-800 dark:text-amber-300"
                          />
                          <button
                            type="button"
                            onClick={() => setEditingCodeId(null)}
                            className="text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white cursor-pointer"
                          >
                            Selesai
                          </button>
                        </div>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
                          <code className="px-1.5 py-0.5 rounded bg-slate-100/80 dark:bg-white/[0.05] border border-slate-200 dark:border-slate-700/60 font-mono text-slate-700 dark:text-slate-300">
                            {effectiveCode}
                          </code>
                          {isSuperAdmin && (
                            <button
                              type="button"
                              onClick={() => setEditingCodeId(it.id)}
                              className="text-amber-700 dark:text-amber-300 hover:underline cursor-pointer ml-0.5"
                            >
                              Ubah ID
                            </button>
                          )}
                        </span>
                      )}
                    </div>
                  </td>

                  {/* Pemilih Zona + Kategori + Satuan + Dropdown Master Grup */}
                  <td className="py-2.5 px-3 space-y-2 align-top">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <div
                        className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#0b1220] p-0.5"
                        role="group"
                        aria-label={`Zona Area ${it.name}`}
                      >
                        {(['Area Luar', 'Area Dalam'] as const).map((zone) => {
                          const active = it.area_zone === zone;
                          return (
                            <button
                              key={zone}
                              type="button"
                              onClick={() => updateDraft(it.id, { area_zone: zone })}
                              className={`px-2 py-1 rounded-md text-[10px] font-bold transition cursor-pointer ${
                                active
                                  ? zone === 'Area Luar'
                                    ? 'bg-sky-500/25 text-sky-700 dark:text-sky-300 border border-sky-400/50'
                                    : 'bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 border border-emerald-400/50'
                                  : 'text-slate-500 dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-slate-100'
                              }`}
                            >
                              {zone}
                            </button>
                          );
                        })}
                      </div>

                      <SearchableSelect
                        value={catPreset}
                        onChange={(val) =>
                          handleRowCategoryPresetChange(it, val as ItemCategoryPreset)
                        }
                        aria-label={`Kategori ${it.name}`}
                        className="luxury-input px-2 py-1 rounded-lg text-[10px] font-semibold"
                      >
                        <option value="suhu">Suhu</option>
                        <option value="energi_sebagian">Energi Rutin</option>
                        <option value="energi_penuh">Energi Shift 3</option>
                      </SearchableSelect>

                      <input
                        type="text"
                        value={it.unit}
                        onChange={(e) => updateDraft(it.id, { unit: e.target.value })}
                        placeholder="Satuan"
                        aria-label={`Satuan ${it.name}`}
                        className="luxury-input w-14 px-2 py-1 rounded-lg text-[10px] font-mono text-center"
                      />
                    </div>

                    {isCustomGroup ? (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={it.group_name}
                          onChange={(e) => updateDraft(it.id, { group_name: e.target.value })}
                          placeholder="Nama grup baru..."
                          className="luxury-input flex-1 px-2.5 py-1 rounded-lg text-[11px] text-amber-800 dark:text-amber-300"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setCustomGroupInputById((prev) => ({ ...prev, [it.id]: false }))
                          }
                          className="text-[10px] text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white px-1.5 cursor-pointer"
                        >
                          List
                        </button>
                      </div>
                    ) : (
                      <SearchableSelect
                        value={groupInMaster ? it.group_name : '__custom__'}
                        onChange={(val) => {
                          if (val === '__add_new__') {
                            setCustomGroupInputById((prev) => ({ ...prev, [it.id]: true }));
                            updateDraft(it.id, { group_name: '' });
                          } else if (val !== '__custom__') {
                            updateDraft(it.id, { group_name: val });
                          }
                        }}
                        aria-label={`Master Grup ${it.name}`}
                        className="luxury-input w-full px-2.5 py-1 rounded-lg text-[11px] font-semibold text-slate-700 dark:text-slate-200"
                      >
                        {!groupInMaster && (
                          <option value="__custom__">{it.group_name || '(Pilih Grup)'}</option>
                        )}
                        {masterGroupNames.map((gName) => (
                          <option key={gName} value={gName}>
                            Grup: {gName}
                          </option>
                        ))}
                        <option value="__add_new__">+ Grup Baru...</option>
                      </SearchableSelect>
                    )}
                  </td>

                  {/* Kolom input angka Urutan WA/PDF khusus di tab Semua */}
                  {filterCat === 'all' && (
                    <td className="py-2.5 px-3 text-center align-top">
                      <input
                        type="number"
                        min={1}
                        value={it.report_order ?? it.sort_order}
                        onChange={(e) =>
                          updateDraft(it.id, {
                            report_order: Math.max(1, Number(e.target.value) || 1),
                          })
                        }
                        aria-label={`Urutan WA/PDF ${it.name}`}
                        className="luxury-input w-16 p-1.5 rounded-lg text-center font-mono font-bold text-xs text-amber-800 dark:text-amber-300"
                      />
                    </td>
                  )}

                  <td className="py-2.5 px-3 align-top">
                    {it.tipe_input === 'angka' ? (
                      <input
                        type="number"
                        step="0.1"
                        value={it.min_val ?? ''}
                        onChange={(e) =>
                          updateDraft(it.id, {
                            min_val: e.target.value === '' ? null : Number(e.target.value),
                          })
                        }
                        className="luxury-input w-16 p-1.5 rounded-lg text-right font-semibold text-xs"
                      />
                    ) : (
                      <span className="text-slate-500 dark:text-slate-400">—</span>
                    )}
                  </td>

                  <td className="py-2.5 px-3 align-top">
                    {it.tipe_input === 'angka' ? (
                      <input
                        type="number"
                        step="0.1"
                        value={it.max_val ?? ''}
                        onChange={(e) =>
                          updateDraft(it.id, {
                            max_val: e.target.value === '' ? null : Number(e.target.value),
                          })
                        }
                        className="luxury-input w-16 p-1.5 rounded-lg text-right font-semibold text-xs"
                      />
                    ) : (
                      <span className="text-slate-500 dark:text-slate-400">—</span>
                    )}
                  </td>

                  <td className="py-2.5 px-3 align-top">
                    {it.tipe_input === 'angka' ? (
                      <input
                        type="number"
                        step="0.1"
                        min={0}
                        max={10}
                        value={it.margin}
                        onChange={(e) => updateDraft(it.id, { margin: Number(e.target.value) })}
                        className="luxury-input w-16 p-1.5 rounded-lg text-right text-xs"
                      />
                    ) : (
                      <span className="text-slate-500 dark:text-slate-400">—</span>
                    )}
                  </td>

                  <td className="py-2.5 px-3 text-center align-top pt-4">
                    <input
                      type="checkbox"
                      checked={it.is_active}
                      onChange={(e) => updateDraft(it.id, { is_active: e.target.checked })}
                      aria-label={`Aktifkan ${it.name}`}
                      className="accent-amber-600 dark:accent-[#f59e0b] w-4 h-4 cursor-pointer"
                    />
                  </td>

                  <td className="py-2.5 px-3 text-right align-top">
                    <div className="inline-flex items-center justify-end gap-1.5">
                      <TactileButton
                        variant={hasEdit ? 'gold' : 'secondary'}
                        disabled={savingId === it.id || checkingDeleteId === it.id}
                        onClick={() => handleSaveSingle(it)}
                        className="px-3 py-1.5 text-xs font-bold"
                      >
                        {savingId === it.id ? '...' : 'Simpan'}
                      </TactileButton>

                      {isAdminLevel && (
                        <TactileButton
                          variant="danger"
                          icon="trash"
                          iconSize="xs"
                          disabled={checkingDeleteId === it.id || savingId === it.id}
                          onClick={() => void handleRequestDelete(it)}
                          title="Hapus / Gabungkan Riwayat Titik"
                          className="px-2.5 py-1.5 text-xs font-bold"
                        >
                          {checkingDeleteId === it.id ? '...' : 'Hapus'}
                        </TactileButton>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}

            {filteredItems.length === 0 && (
              <tr>
                <td
                  colSpan={filterCat === 'all' ? 9 : 8}
                  className="py-10 text-center text-xs text-slate-500 dark:text-slate-400"
                >
                  Tidak ada titik ukur yang sesuai dengan filter saat ini.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Modal + Tambah Item Baru (Otomatis isi Kategori sesuai Sub Top Bar Aktif) */}
      <DraggableModal
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        title="Tambah Item Titik Monitoring Baru"
        icon="plus"
        size="lg"
      >
        <form onSubmit={handleCreateNewItem} className="space-y-4">
          {addError && (
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-500/45 text-xs text-red-700 dark:text-red-300 font-semibold">
              {addError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-200 block mb-1">
                Nama Titik *
              </label>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="mis. Chiller Baru 2"
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-200 block mb-1">
                Kode Sistem / ID Unik
              </label>
              <input
                type="text"
                value={newCode}
                onChange={(e) =>
                  setNewCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))
                }
                placeholder="Otomatis dari Nama Titik jika kosong"
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-200 block mb-1">
                Kategori *
              </label>
              <SearchableSelect
                value={newCatPreset}
                onChange={(val) => {
                  const next = val as ItemCategoryPreset;
                  setNewCatPreset(next);
                  if (next !== 'suhu') {
                    setNewZone('Area Luar');
                    if (newUnit === '°C') setNewUnit('kWh');
                  } else {
                    if (newUnit === 'kWh') setNewUnit('°C');
                  }
                }}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
              >
                <option value="suhu">Suhu</option>
                <option value="energi_sebagian">Energi Rutin (Shift 1–3)</option>
                <option value="energi_penuh">Energi Shift 3</option>
              </SearchableSelect>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-200 block mb-1">
                Zona Area *
              </label>
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60">
                {(['Area Luar', 'Area Dalam'] as const).map((z) => (
                  <button
                    key={z}
                    type="button"
                    onClick={() => setNewZone(z)}
                    className={`py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                      newZone === z
                        ? z === 'Area Luar'
                          ? 'bg-sky-500/25 text-sky-700 dark:text-sky-300 border border-sky-400/50'
                          : 'bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 border border-emerald-400/50'
                        : 'text-slate-500 dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-slate-100'
                    }`}
                  >
                    {z}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-200 block mb-1">
                Master Grup Laporan *
              </label>
              {newGroupIsCustom ? (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    required
                    value={newGroup}
                    onChange={(e) => setNewGroup(e.target.value)}
                    placeholder="Ketik nama grup baru..."
                    className="luxury-input flex-1 px-3 py-2 rounded-xl text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setNewGroupIsCustom(false);
                      setNewGroup(masterGroupNames[0] || newZone);
                    }}
                    className="text-xs text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white px-2 cursor-pointer"
                  >
                    List
                  </button>
                </div>
              ) : (
                <SearchableSelect
                  value={newGroup}
                  onChange={(val) => {
                    if (val === '__add_new__') {
                      setNewGroupIsCustom(true);
                      setNewGroup('');
                    } else {
                      setNewGroup(val);
                    }
                  }}
                  className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
                >
                  {masterGroupNames.map((gName) => (
                    <option key={gName} value={gName}>
                      {gName}
                    </option>
                  ))}
                  <option value="__add_new__">+ Grup Baru...</option>
                </SearchableSelect>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-200 block mb-1">
                Satuan
              </label>
              <input
                type="text"
                value={newUnit}
                onChange={(e) => setNewUnit(e.target.value)}
                placeholder="°C / kWh / m³ / %"
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-200 block mb-1">
                Tipe Input
              </label>
              <SearchableSelect
                value={newTipeInput}
                onChange={(val) => setNewTipeInput(val as MonitoringTipeInput)}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
              >
                <option value="angka">Angka</option>
                <option value="pilihan">Pilihan Tombol</option>
                <option value="dropdown">Dropdown</option>
              </SearchableSelect>
            </div>

            <div className="flex items-end pb-2 gap-4">
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newIsActive}
                  onChange={(e) => setNewIsActive(e.target.checked)}
                  className="accent-amber-600 dark:accent-[#f59e0b] w-4 h-4"
                />
                Status Aktif
              </label>

              {newCatPreset !== 'suhu' && newTipeInput === 'angka' && (
                <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newKumulatif}
                    onChange={(e) => setNewKumulatif(e.target.checked)}
                    className="accent-amber-600 dark:accent-[#f59e0b]"
                  />
                  Kumulatif
                </label>
              )}
            </div>
          </div>

          {newTipeInput === 'angka' ? (
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-200 block mb-1">
                  Min (Opsional)
                </label>
                <input
                  type="number"
                  step="0.1"
                  value={newMin}
                  onChange={(e) => setNewMin(e.target.value)}
                  placeholder="Kosong = manual"
                  className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-200 block mb-1">
                  Max (Opsional)
                </label>
                <input
                  type="number"
                  step="0.1"
                  value={newMax}
                  onChange={(e) => setNewMax(e.target.value)}
                  placeholder="Kosong = manual"
                  className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-200 block mb-1">
                  Margin (±)
                </label>
                <input
                  type="number"
                  step="0.1"
                  min={0}
                  value={newMargin}
                  onChange={(e) => setNewMargin(e.target.value)}
                  className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                />
              </div>
            </div>
          ) : (
            <div>
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-200 block mb-1">
                Opsi Pilihan (pisahkan dengan koma)
              </label>
              <input
                type="text"
                value={newOpsi}
                onChange={(e) => setNewOpsi(e.target.value)}
                placeholder="mis. Hijau,Kuning,Merah atau 25,50,75,100"
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <TactileButton
              variant="secondary"
              onClick={() => setAddModalOpen(false)}
              className="px-4 py-2 text-xs"
            >
              Batal
            </TactileButton>
            <TactileButton
              type="submit"
              variant="gold"
              icon="disk"
              iconVariant="sr"
              disabled={createItem.isPending}
              className="px-5 py-2 text-xs font-bold"
            >
              {createItem.isPending ? 'Menyimpan...' : 'Simpan Item Baru'}
            </TactileButton>
          </div>
        </form>
      </DraggableModal>

      {/* Modal Atur Urutan Grup Laporan (WA & PDF) */}
      <MonitoringReportGroupsModal
        open={reportGroupsOpen}
        onClose={() => setReportGroupsOpen(false)}
      />

      {/* Modal Pengaturan Notifikasi WA (Khusus Super Admin & Admin) */}
      <MonitoringWaSettingsModal
        open={waSettingsOpen}
        onClose={() => setWaSettingsOpen(false)}
      />

      {/* Modal Hapus / Merge Riwayat / Arsip Titik (Khusus Super Admin & Admin) */}
      <MonitoringDeleteMergeModal
        open={Boolean(deleteSourceItem && deleteHistoryInfo)}
        onClose={() => {
          setDeleteSourceItem(null);
          setDeleteHistoryInfo(null);
        }}
        sourceItem={deleteSourceItem}
        historyInfo={deleteHistoryInfo}
        allItems={items}
        onCompleted={(msg) => {
          setCustomOrderByScope({});
          setFeedback(msg);
        }}
      />
    </div>
  );
};
