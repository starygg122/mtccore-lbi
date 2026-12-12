import React, { useMemo, useState } from 'react';
import {
  checkMonitoringItemHistory,
  MonitoringAreaZone,
  MonitoringItem,
  MonitoringItemHistoryCheck,
  MonitoringJenisShift,
  MonitoringTipeInput,
  useCreateMonitoringItem,
  useReorderMonitoringItems,
  useSaveMonitoringItem,
} from '../../hooks/useMonitoringQueries';
import { canManageSpecialConfig, isAdminOrSuper } from '../../lib/rbac';
import { useTabStore } from '../../stores/useTabStore';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { MonitoringWaSettingsModal } from './MonitoringWaSettingsModal';
import { MonitoringDeleteMergeModal } from './MonitoringDeleteMergeModal';

interface MonitoringLimitsPanelProps {
  items: MonitoringItem[];
}

type CategoryFilter = 'all' | 'suhu' | 'sebagian' | 'penuh';
type ZoneFilter = 'all' | MonitoringAreaZone;
type NameSortMode = 'order' | 'az' | 'za';
type ItemCategoryPreset = 'suhu' | 'energi_sebagian' | 'energi_penuh';

const BASE_GROUP_PRESETS = [
  'Area Luar',
  'Area Dalam',
  'Pendingin',
  'Produksi',
  'Utility',
  'Listrik LBI 1',
  'Listrik LBI 2',
  'Air',
  'Gas',
];

function itemToCategoryPreset(it: Pick<MonitoringItem, 'category' | 'jenis_shift'>): ItemCategoryPreset {
  if (it.category === 'suhu') return 'suhu';
  return it.jenis_shift === 'penuh' ? 'energi_penuh' : 'energi_sebagian';
}

export const MonitoringLimitsPanel: React.FC<MonitoringLimitsPanelProps> = ({ items }) => {
  const { currentUser } = useTabStore();
  const isSuperAdmin = canManageSpecialConfig(currentUser?.role);
  const isAdminLevel = isAdminOrSuper(currentUser?.role);

  const saveItem = useSaveMonitoringItem();
  const createItem = useCreateMonitoringItem();
  const reorderItems = useReorderMonitoringItems();

  const [editedById, setEditedById] = useState<Record<string, Partial<MonitoringItem>>>({});
  const [codeDraftById, setCodeDraftById] = useState<Record<string, string>>({});
  const [editingCodeId, setEditingCodeId] = useState<string | null>(null);
  const [customOrderIds, setCustomOrderIds] = useState<string[] | null>(null);
  const [filterCat, setFilterCat] = useState<CategoryFilter>('all');
  const [filterZone, setFilterZone] = useState<ZoneFilter>('all');
  const [nameSort, setNameSort] = useState<NameSortMode>('order');
  const [search, setSearch] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Modal Pengaturan Notifikasi WA (Super Admin & Admin)
  const [waSettingsOpen, setWaSettingsOpen] = useState(false);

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
  const [newGroup, setNewGroup] = useState('Area Dalam');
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

  const groupPresets = useMemo(() => {
    const set = new Set<string>(BASE_GROUP_PRESETS);
    for (const it of items) {
      if (it.group_name?.trim()) set.add(it.group_name.trim());
    }
    return Array.from(set);
  }, [items]);

  const drafts = useMemo(() => {
    const byId = new Map(items.map((it) => [it.id, it]));
    const orderedIds = customOrderIds
      ? customOrderIds
          .filter((id) => byId.has(id))
          .concat(items.map((i) => i.id).filter((id) => !customOrderIds.includes(id)))
      : items.map((i) => i.id);

    return orderedIds.map((id, idx) => {
      const base = byId.get(id)!;
      return {
        ...base,
        ...(editedById[id] || {}),
        sort_order: customOrderIds ? idx + 1 : base.sort_order,
      };
    });
  }, [items, editedById, customOrderIds]);

  const orderDirty = customOrderIds !== null;

  const categoryCounts = useMemo(() => {
    const makeStat = (list: MonitoringItem[]) => ({
      total: list.length,
      luar: list.filter((x) => x.area_zone === 'Area Luar').length,
      dalam: list.filter((x) => x.area_zone === 'Area Dalam').length,
    });
    const suhuList = drafts.filter((x) => x.category === 'suhu');
    const sebList = drafts.filter((x) => x.category === 'energi' && x.jenis_shift === 'sebagian');
    const penList = drafts.filter((x) => x.category === 'energi' && x.jenis_shift === 'penuh');
    return {
      all: makeStat(drafts),
      suhu: makeStat(suhuList),
      sebagian: makeStat(sebList),
      penuh: makeStat(penList),
    };
  }, [drafts]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = drafts.filter((it) => {
      if (filterCat === 'suhu' && it.category !== 'suhu') return false;
      if (filterCat === 'sebagian' && !(it.category === 'energi' && it.jenis_shift === 'sebagian')) {
        return false;
      }
      if (filterCat === 'penuh' && !(it.category === 'energi' && it.jenis_shift === 'penuh')) {
        return false;
      }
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
  }, [drafts, filterCat, filterZone, search, nameSort]);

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
      // Default zona untuk kategori Energi otomatis diarahkan ke Area Luar bila sebelumnya masih Suhu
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
    const nextIds = drafts.map((x) => x.id);
    const a = nextIds.indexOf(itemId);
    const b = nextIds.indexOf(targetId);
    if (a < 0 || b < 0) return;
    [nextIds[a], nextIds[b]] = [nextIds[b], nextIds[a]];
    setCustomOrderIds(nextIds);
  };

  const handleDropOn = (targetId: string) => {
    if (!draggingId || draggingId === targetId) {
      setDraggingId(null);
      setDragOverId(null);
      return;
    }

    if (nameSort !== 'order') setNameSort('order');
    const nextIds = drafts.map((x) => x.id);
    const fromIdx = nextIds.indexOf(draggingId);
    const toIdx = nextIds.indexOf(targetId);
    if (fromIdx >= 0 && toIdx >= 0) {
      const [moved] = nextIds.splice(fromIdx, 1);
      nextIds.splice(toIdx, 0, moved);
      setCustomOrderIds(nextIds);
    }
    setDraggingId(null);
    setDragOverId(null);
  };

  const handleSaveOrder = async () => {
    if (!customOrderIds) return;
    setFeedback(null);
    try {
      await reorderItems.mutateAsync(drafts.map((x) => x.id));
      setCustomOrderIds(null);
      setFeedback('Urutan seluruh titik monitoring berhasil disimpan permanen.');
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
      alert('Nama Grup / Kategori Area wajib diisi minimal 2 karakter.');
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

  const handleOpenAddModal = () => {
    setAddError(null);
    setNewName('');
    setNewCode('');
    setNewCatPreset('suhu');
    setNewZone('Area Dalam');
    setNewGroup('Area Dalam');
    setNewUnit('°C');
    setNewMin('');
    setNewMax('');
    setNewMargin('0');
    setNewTipeInput('angka');
    setNewOpsi('');
    setNewKumulatif(false);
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
      setAddModalOpen(false);
      setFeedback(
        `Titik baru "${created.name}" (${created.area_zone}) berhasil ditambahkan & langsung aktif di Form Input, WA, serta PDF.`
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
      <div className="p-6 rounded-2xl bg-[#0E1117] border border-red-500/35 text-xs text-[#FCA5A5]">
        Akses ditolak: hanya Super Admin dan Admin yang dapat mengakses Setting Suhu &amp; Energi.
      </div>
    );
  }

  return (
    <div className="w-full space-y-4 pb-12">
      <datalist id="monitoring-group-presets">
        {groupPresets.map((g) => (
          <option key={g} value={g} />
        ))}
      </datalist>

      {/* Header + Tombol Aksi Kanan Atas */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <StatusBadge tone="waspada" label="Super Admin & Admin" icon="shield-check" />
          </div>
          <h2 className="text-xl font-bold text-[#F8FAFC]">Setting Suhu &amp; Energi</h2>
          <p className="text-xs text-[#A1A1AA]">
            Kelola titik ukur, zona (<strong className="text-[#E4E4E7]">Area Luar</strong> /{' '}
            <strong className="text-[#E4E4E7]">Area Dalam</strong>), kategori, batas Min/Max/Margin,
            serta status Aktif, Hapus aman, atau Merge riwayat.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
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
            disabled={!orderDirty || reorderItems.isPending}
            onClick={handleSaveOrder}
            className="px-4 py-2 text-xs font-bold"
          >
            {reorderItems.isPending
              ? 'Menyimpan Urutan...'
              : orderDirty
              ? 'Simpan Urutan Baru'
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

      {/* Info Kode Sistem & Toggle Aktif */}
      <div className="px-4 py-3 rounded-2xl bg-[#0E1117] border border-sky-500/25 text-xs text-[#CBD5E1] flex items-start gap-2.5">
        <FlaticonIcon name="info" variant="sr" size="sm" className="text-sky-400 shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          <strong className="text-[#F8FAFC]">Kontrol Zona &amp; Status Aktif:</strong> Titik yang
          dinonaktifkan lewat checkbox <strong>AKTIF</strong> otomatis disembunyikan dari form Input
          Monitoring teknisi namun riwayat lamanya tetap aman di database.
          {isSuperAdmin
            ? ' Super Admin dapat menyesuaikan Kode Sistem melalui "Ubah ID".'
            : ' Kode Sistem terkunci read-only bagi Admin.'}
        </p>
      </div>

      {orderDirty && (
        <div className="px-4 py-2.5 rounded-xl bg-amber-500/12 border border-amber-500/35 text-xs text-[#FCD34D] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-semibold">
            <FlaticonIcon name="triangle-warning" variant="sr" size="md" />
            <span>
              Urutan titik telah diubah. Klik &quot;Simpan Urutan Baru&quot; agar tersinkron ke Form
              Input, WhatsApp, &amp; PDF.
            </span>
          </div>
        </div>
      )}

      {feedback && (
        <div className="px-4 py-2.5 rounded-xl bg-emerald-500/12 border border-emerald-500/35 text-xs text-[#6EE7B7] font-medium flex items-center gap-2">
          <FlaticonIcon name="check-circle" variant="sr" size="md" />
          <span>{feedback}</span>
        </div>
      )}

      {/* Sub-Tab Kategori + Badge Counter Area Luar vs Area Dalam */}
      <div className="bg-[#0E1117] p-3 rounded-2xl border border-white/[0.08] space-y-3">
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
                      ? 'bg-[#D4AF37]/15 text-[#F3DC99] border-[#D4AF37]/45'
                      : 'bg-[#141821] text-[#A1A1AA] border-white/[0.06] hover:text-[#F8FAFC]'
                  }`}
                >
                  <span>
                    {f.label} ({f.stat.total})
                  </span>
                  <span className="inline-flex items-center gap-1 text-[10px] font-mono">
                    <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-400/25">
                      Luar {f.stat.luar}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-400/25">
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
              className="text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama titik, area, atau ID..."
              className="luxury-input w-full pl-9 pr-3 py-2 rounded-xl text-xs"
            />
          </div>
        </div>
      </div>

      {/* Tabel Setting Suhu & Energi (Tanpa tombol Hapus — hanya toggle AKTIF) */}
      <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] overflow-x-auto shadow-[var(--shadow-luxury-card)]">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#141821] border-b border-white/[0.08] text-[#A1A1AA] uppercase">
            <tr>
              <th className="py-3 px-3 w-24">Urutan</th>
              <th className="py-3 px-3 min-w-[240px]">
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
                        ? 'bg-[#D4AF37]/20 border-[#D4AF37]/50 text-[#F3DC99]'
                        : 'bg-[#0B0D12] border-white/[0.10] text-[#CBD5E1] hover:border-[#D4AF37]/35'
                    }`}
                  >
                    {nameSort === 'az' ? 'Sort: A–Z' : nameSort === 'za' ? 'Sort: Z–A' : 'Sort: Master'}
                  </button>
                </div>
              </th>
              <th className="py-3 px-3 min-w-[270px]">
                <div className="flex items-center justify-between gap-2">
                  <span>GRUP / AREA</span>
                  <select
                    value={filterZone}
                    onChange={(e) => setFilterZone(e.target.value as ZoneFilter)}
                    aria-label="Filter Zona Area"
                    className="luxury-input px-2 py-0.5 rounded-md text-[10px] font-bold normal-case text-[#F3DC99]"
                  >
                    <option value="all">Semua Zona</option>
                    <option value="Area Luar">Area Luar</option>
                    <option value="Area Dalam">Area Dalam</option>
                  </select>
                </div>
              </th>
              <th className="py-3 px-3">Min</th>
              <th className="py-3 px-3">Max</th>
              <th className="py-3 px-3">Margin (±)</th>
              <th className="py-3 px-3 text-center">AKTIF</th>
              <th className="py-3 px-3 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
            {filteredItems.map((it, idx) => {
              const isDragging = draggingId === it.id;
              const isDragTarget = dragOverId === it.id && draggingId !== it.id;
              const hasEdit = Boolean(editedById[it.id] || codeDraftById[it.id]);
              const isEditingCode = isSuperAdmin && editingCodeId === it.id;
              const effectiveCode = codeDraftById[it.id] ?? it.code;
              const catPreset = itemToCategoryPreset(it);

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
                      ? 'opacity-55 bg-[#090B0F]'
                      : isDragging
                      ? 'bg-[#D4AF37]/12 opacity-80'
                      : isDragTarget
                      ? 'bg-[#141821] border-t-2 border-[#D4AF37]'
                      : hasEdit
                      ? 'bg-[#D4AF37]/[0.04]'
                      : 'hover:bg-white/[0.03]'
                  }`}
                >
                  <td className="py-2.5 px-3 align-top">
                    <div className="flex items-center gap-1">
                      <span
                        title="Tarik untuk urutkan (Drag & Drop)"
                        className="cursor-grab active:cursor-grabbing text-[#71717A] hover:text-[#E8C670] p-1"
                      >
                        <FlaticonIcon name="menu-dots-vertical" size="sm" />
                      </span>
                      <span className="font-mono text-[11px] text-[#A1A1AA] w-6 text-center">
                        {it.sort_order}
                      </span>
                      <div className="flex flex-col">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveItemByDelta(it.id, -1)}
                          title="Naikkan urutan"
                          className="luxury-tactile p-0.5 rounded text-[#A1A1AA] hover:text-[#F3DC99] disabled:opacity-25 cursor-pointer"
                        >
                          <FlaticonIcon name="angle-small-up" size="xs" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === filteredItems.length - 1}
                          onClick={() => moveItemByDelta(it.id, 1)}
                          title="Turunkan urutan"
                          className="luxury-tactile p-0.5 rounded text-[#A1A1AA] hover:text-[#F3DC99] disabled:opacity-25 cursor-pointer"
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
                      className="luxury-input w-full px-2.5 py-1.5 rounded-lg font-semibold text-xs text-[#F8FAFC]"
                    />
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      <span
                        className={`px-1.5 py-0.5 rounded font-semibold border ${
                          it.area_zone === 'Area Luar'
                            ? 'bg-sky-500/15 border-sky-500/35 text-sky-300'
                            : 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                        }`}
                      >
                        {it.area_zone}
                      </span>
                      <span className="text-[#CBD5E1]">
                        {it.group_name}
                        {it.unit ? ` · ${it.unit}` : ''}
                      </span>
                      <span className="text-white/[0.15]">|</span>
                      {isEditingCode ? (
                        <div className="inline-flex items-center gap-1">
                          <span className="text-[#A1A1AA]">ID:</span>
                          <input
                            type="text"
                            value={effectiveCode}
                            onChange={(e) =>
                              setCodeDraftById((prev) => ({
                                ...prev,
                                [it.id]: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''),
                              }))
                            }
                            className="luxury-input w-28 px-1.5 py-0.5 rounded font-mono text-[10px] text-[#F3DC99]"
                          />
                          <button
                            type="button"
                            onClick={() => setEditingCodeId(null)}
                            className="text-[#A1A1AA] hover:text-white cursor-pointer"
                          >
                            Selesai
                          </button>
                        </div>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[#71717A]">
                          <code className="px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/[0.08] font-mono text-[#CBD5E1]">
                            {effectiveCode}
                          </code>
                          {isSuperAdmin && (
                            <button
                              type="button"
                              onClick={() => setEditingCodeId(it.id)}
                              className="text-[#E8C670] hover:underline cursor-pointer ml-0.5"
                            >
                              Ubah ID
                            </button>
                          )}
                        </span>
                      )}
                    </div>
                  </td>

                  {/* Pemilih Eksplisit Zona (Area Luar / Area Dalam) + Kategori + Satuan + Grup */}
                  <td className="py-2.5 px-3 space-y-2 align-top">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {/* Segmented Toggle Eksplisit Area Luar vs Area Dalam */}
                      <div
                        className="inline-flex items-center rounded-lg border border-white/[0.10] bg-[#0B0D12] p-0.5"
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
                                    ? 'bg-sky-500/25 text-sky-200 border border-sky-400/50'
                                    : 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/50'
                                  : 'text-[#71717A] hover:text-[#E4E4E7]'
                              }`}
                            >
                              {zone}
                            </button>
                          );
                        })}
                      </div>

                      <select
                        value={catPreset}
                        onChange={(e) =>
                          handleRowCategoryPresetChange(it, e.target.value as ItemCategoryPreset)
                        }
                        aria-label={`Kategori ${it.name}`}
                        className="luxury-input px-2 py-1 rounded-lg text-[10px] font-semibold"
                      >
                        <option value="suhu">Suhu</option>
                        <option value="energi_sebagian">Energi Rutin</option>
                        <option value="energi_penuh">Energi Shift 3</option>
                      </select>

                      <input
                        type="text"
                        value={it.unit}
                        onChange={(e) => updateDraft(it.id, { unit: e.target.value })}
                        placeholder="Satuan"
                        aria-label={`Satuan ${it.name}`}
                        className="luxury-input w-14 px-2 py-1 rounded-lg text-[10px] font-mono text-center"
                      />
                    </div>

                    <input
                      type="text"
                      list="monitoring-group-presets"
                      value={it.group_name}
                      onChange={(e) => updateDraft(it.id, { group_name: e.target.value })}
                      placeholder="Sub-Kategori / Grup Rekap..."
                      aria-label={`Grup sub kategori ${it.name}`}
                      className="luxury-input w-full px-2.5 py-1 rounded-lg text-[11px] text-[#CBD5E1]"
                    />
                  </td>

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
                      <span className="text-[#71717A]">—</span>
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
                      <span className="text-[#71717A]">—</span>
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
                      <span className="text-[#71717A]">—</span>
                    )}
                  </td>

                  <td className="py-2.5 px-3 text-center align-top pt-4">
                    <input
                      type="checkbox"
                      checked={it.is_active}
                      onChange={(e) => updateDraft(it.id, { is_active: e.target.checked })}
                      aria-label={`Aktifkan ${it.name}`}
                      className="accent-[#D4AF37] w-4 h-4 cursor-pointer"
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
                <td colSpan={8} className="py-10 text-center text-xs text-[#71717A]">
                  Tidak ada titik ukur yang sesuai dengan filter saat ini.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Modal + Tambah Item Baru */}
      <DraggableModal
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        title="Tambah Item Titik Monitoring Baru"
        icon="plus"
        size="lg"
      >
        <form onSubmit={handleCreateNewItem} className="space-y-4">
          {addError && (
            <div className="p-3 rounded-xl bg-red-500/12 border border-red-500/45 text-xs text-[#FCA5A5] font-semibold">
              {addError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-[#E4E4E7] block mb-1">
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
              <label className="text-xs font-semibold text-[#E4E4E7] block mb-1">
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
              <label className="text-xs font-semibold text-[#E4E4E7] block mb-1">
                Kategori *
              </label>
              <select
                value={newCatPreset}
                onChange={(e) => {
                  const next = e.target.value as ItemCategoryPreset;
                  setNewCatPreset(next);
                  // Default Zona Area otomatis: Energi -> Area Luar, Suhu -> tetap pilihan user / Area Dalam
                  if (next !== 'suhu') {
                    setNewZone('Area Luar');
                    if (!newGroup || newGroup === 'Area Dalam') setNewGroup('Area Luar');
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
              </select>
            </div>

            <div>
              <label className="text-xs font-semibold text-[#E4E4E7] block mb-1">
                Zona Area *
              </label>
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#0B0D12] border border-white/[0.10]">
                {(['Area Luar', 'Area Dalam'] as const).map((z) => (
                  <button
                    key={z}
                    type="button"
                    onClick={() => {
                      setNewZone(z);
                      if (!newGroup || newGroup === 'Area Luar' || newGroup === 'Area Dalam') {
                        setNewGroup(z);
                      }
                    }}
                    className={`py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                      newZone === z
                        ? z === 'Area Luar'
                          ? 'bg-sky-500/25 text-sky-200 border border-sky-400/50'
                          : 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/50'
                        : 'text-[#71717A] hover:text-[#E4E4E7]'
                    }`}
                  >
                    {z}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-[#E4E4E7] block mb-1">
                Sub-Grup Rekap
              </label>
              <input
                type="text"
                list="monitoring-group-presets"
                value={newGroup}
                onChange={(e) => setNewGroup(e.target.value)}
                placeholder="mis. Pendingin / Energy - Air"
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="text-xs font-semibold text-[#E4E4E7] block mb-1">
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
              <label className="text-xs font-semibold text-[#E4E4E7] block mb-1">
                Tipe Input
              </label>
              <select
                value={newTipeInput}
                onChange={(e) => setNewTipeInput(e.target.value as MonitoringTipeInput)}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
              >
                <option value="angka">Angka</option>
                <option value="pilihan">Pilihan Tombol</option>
                <option value="dropdown">Dropdown</option>
              </select>
            </div>

            <div className="flex items-end pb-2 gap-4">
              <label className="flex items-center gap-2 text-xs text-[#E4E4E7] cursor-pointer">
                <input
                  type="checkbox"
                  checked={newIsActive}
                  onChange={(e) => setNewIsActive(e.target.checked)}
                  className="accent-[#D4AF37] w-4 h-4"
                />
                Status Aktif
              </label>

              {newCatPreset !== 'suhu' && newTipeInput === 'angka' && (
                <label className="flex items-center gap-2 text-xs text-[#E4E4E7] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newKumulatif}
                    onChange={(e) => setNewKumulatif(e.target.checked)}
                    className="accent-[#D4AF37]"
                  />
                  Kumulatif
                </label>
              )}
            </div>
          </div>

          {newTipeInput === 'angka' ? (
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="text-xs font-semibold text-[#E4E4E7] block mb-1">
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
                <label className="text-xs font-semibold text-[#E4E4E7] block mb-1">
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
                <label className="text-xs font-semibold text-[#E4E4E7] block mb-1">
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
              <label className="text-xs font-semibold text-[#E4E4E7] block mb-1">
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
          setCustomOrderIds(null);
          setFeedback(msg);
        }}
      />
    </div>
  );
};
