import React, { useMemo, useState } from 'react';
import {
  MonitoringItem,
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

interface MonitoringLimitsPanelProps {
  items: MonitoringItem[];
}

type CategoryFilter = 'all' | 'suhu' | 'sebagian' | 'penuh';

const BASE_GROUP_PRESETS = [
  'Pendingin',
  'Produksi',
  'Utility',
  'Listrik LBI 1',
  'Listrik LBI 2',
  'Air',
  'Gas',
];

export const MonitoringLimitsPanel: React.FC<MonitoringLimitsPanelProps> = ({ items }) => {
  const { currentUser } = useTabStore();
  const isSuperAdmin = canManageSpecialConfig(currentUser?.role);
  const isAdminLevel = isAdminOrSuper(currentUser?.role);

  const saveItem = useSaveMonitoringItem();
  const createItem = useCreateMonitoringItem();
  const reorderItems = useReorderMonitoringItems();

  const [waSettingsOpen, setWaSettingsOpen] = useState(false);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCode, setNewCode] = useState('');
  const [newGroup, setNewGroup] = useState('');
  const [newCategory, setNewCategory] = useState<'suhu' | 'energi'>('suhu');
  const [newUnit, setNewUnit] = useState('°C');
  const [newMin, setNewMin] = useState('');
  const [newMax, setNewMax] = useState('');
  const [newMargin, setNewMargin] = useState('0');
  const [newTipeInput, setNewTipeInput] = useState<MonitoringTipeInput>('angka');
  const [newOpsi, setNewOpsi] = useState('');
  const [newJenisShift, setNewJenisShift] = useState<MonitoringJenisShift>('sebagian');
  const [newKumulatif, setNewKumulatif] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const [editedById, setEditedById] = useState<Record<string, Partial<MonitoringItem>>>({});
  const [codeDraftById, setCodeDraftById] = useState<Record<string, string>>({});
  const [editingCodeId, setEditingCodeId] = useState<string | null>(null);
  const [customOrderIds, setCustomOrderIds] = useState<string[] | null>(null);
  const [filterCat, setFilterCat] = useState<CategoryFilter>('all');
  const [search, setSearch] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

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

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return drafts.filter((it) => {
      if (filterCat === 'suhu' && it.category !== 'suhu') return false;
      if (filterCat === 'sebagian' && !(it.category === 'energi' && it.jenis_shift === 'sebagian')) {
        return false;
      }
      if (filterCat === 'penuh' && !(it.category === 'energi' && it.jenis_shift === 'penuh')) {
        return false;
      }
      if (q) {
        return (
          it.name.toLowerCase().includes(q) ||
          it.code.toLowerCase().includes(q) ||
          it.group_name.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [drafts, filterCat, search]);

  const updateDraft = (id: string, patch: Partial<MonitoringItem>) => {
    setEditedById((prev) => ({
      ...prev,
      [id]: { ...(prev[id] || {}), ...patch },
    }));
  };

  const moveItemByDelta = (itemId: string, delta: -1 | 1) => {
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
      alert('Nama Grup / Area wajib diisi minimal 2 karakter.');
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
      setFeedback(`Master titik "${item.name.trim()}" (${item.group_name.trim()}) berhasil diperbarui & tersinkron ke form + parser WA.`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan standar.';
      alert('Gagal memperbarui master titik: ' + msg);
    } finally {
      setSavingId(null);
    }
  };

  const handleCreateNewItem = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddError(null);
    const trimmedName = newName.trim();
    const trimmedGroup = newGroup.trim();
    const derivedCode = (
      newCode.trim() ||
      trimmedName
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
    ).slice(0, 32);

    if (trimmedName.length < 2) {
      setAddError('Nama Titik / Mesin wajib diisi minimal 2 karakter.');
      return;
    }
    if (trimmedGroup.length < 2) {
      setAddError('Kategori / Grup Area wajib diisi minimal 2 karakter.');
      return;
    }
    if (derivedCode.length < 2) {
      setAddError('Kode Sistem / ID Titik wajib minimal 2 karakter.');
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

    try {
      const created = await createItem.mutateAsync({
        code: derivedCode,
        name: trimmedName,
        group_name: trimmedGroup,
        category: newCategory,
        unit: newUnit.trim(),
        min_val: newTipeInput === 'angka' ? parsedMin : null,
        max_val: newTipeInput === 'angka' ? parsedMax : null,
        margin: Number(newMargin) || 0,
        tipe_input: newTipeInput,
        opsi: newTipeInput === 'angka' ? '' : newOpsi.trim(),
        desimal: newTipeInput === 'angka' ? 1 : 0,
        kumulatif: newCategory === 'energi' && newKumulatif,
        jenis_shift: newCategory === 'suhu' ? 'sebagian' : newJenisShift,
        is_active: true,
        callerRole: currentUser?.role,
      });
      setAddModalOpen(false);
      setNewName('');
      setNewCode('');
      setNewGroup('');
      setNewMin('');
      setNewMax('');
      setNewMargin('0');
      setNewOpsi('');
      setFeedback(
        `Titik baru "${created.name}" (${created.group_name}) berhasil ditambahkan & langsung aktif di Form Input, WA, serta PDF.`
      );
    } catch (err: unknown) {
      setAddError(err instanceof Error ? err.message : 'Gagal menambahkan titik baru.');
    }
  };

  if (!isAdminLevel) {
    return (
      <div className="p-6 rounded-2xl bg-[#0E1117] border border-red-500/35 text-xs text-[#FCA5A5]">
        Akses ditolak: hanya Super Admin dan Admin yang dapat mengakses Setting Master Titik &amp; Pengaturan WA.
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

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <StatusBadge tone="waspada" label="Super Admin & Admin" icon="shield-check" />
          </div>
          <h2 className="text-xl font-bold text-[#F8FAFC]">
            Setting Master Titik (Nama, Grup/Area, Batas &amp; Urutan)
          </h2>
          <p className="text-xs text-[#A1A1AA]">
            Ubah nama mesin/titik, grup area, kategori (Suhu/Energi), batas Min/Max/Margin, atau seret baris untuk mengatur urutan pengisian.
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
            variant="gold"
            icon="plus"
            iconSize="sm"
            onClick={() => {
              setAddError(null);
              setAddModalOpen(true);
            }}
            className="px-3.5 py-2 text-xs font-bold"
          >
            + Tambah Titik / Kategori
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
        </div>
      </div>

      {/* Penjelasan Kode Sistem / ID Titik untuk Kejelasan Operator & Admin */}
      <div className="px-4 py-3 rounded-2xl bg-[#0E1117] border border-sky-500/25 text-xs text-[#CBD5E1] flex items-start gap-2.5">
        <FlaticonIcon name="info" variant="sr" size="sm" className="text-sky-400 shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          <strong className="text-[#F8FAFC]">Kode Sistem / ID Titik</strong> (seperti{' '}
          <code className="px-1 py-0.5 rounded bg-white/[0.06] font-mono text-[11px] text-[#F3DC99]">
            REEFER_1
          </code>
          ,{' '}
          <code className="px-1 py-0.5 rounded bg-white/[0.06] font-mono text-[11px] text-[#F3DC99]">
            LBI1_BP
          </code>
          ) adalah identitas unik database untuk sinkronisasi grafik dan parser Laporan WA.
          {isSuperAdmin
            ? ' Super Admin dapat menyesuaikan Kode Sistem melalui tombol "Ubah ID", sedangkan Admin berfokus pada Nama Titik, Grup/Area, Kategori, Satuan, dan Batas Standar.'
            : ' Kode Sistem terkunci read-only bagi Admin agar integrasi grafik & parser WA tetap aman.'}
        </p>
      </div>

      {orderDirty && (
        <div className="px-4 py-2.5 rounded-xl bg-amber-500/12 border border-amber-500/35 text-xs text-[#FCD34D] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-semibold">
            <FlaticonIcon name="triangle-warning" variant="sr" size="md" />
            <span>
              Urutan titik telah diubah. Klik &quot;Simpan Urutan Baru&quot; agar langsung tampil di Form Input &amp; Snapshot.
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

      <div className="flex flex-wrap items-center justify-between gap-3 bg-[#0E1117] p-3 rounded-2xl border border-white/[0.08]">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { key: 'all', label: `Semua (${drafts.length})` },
              { key: 'suhu', label: `Suhu (${drafts.filter((x) => x.category === 'suhu').length})` },
              {
                key: 'sebagian',
                label: `Energi Rutin (${drafts.filter((x) => x.category === 'energi' && x.jenis_shift === 'sebagian').length})`,
              },
              {
                key: 'penuh',
                label: `Energi Shift 3 (${drafts.filter((x) => x.category === 'energi' && x.jenis_shift === 'penuh').length})`,
              },
            ] as const
          ).map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilterCat(f.key)}
              className={`luxury-tactile px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${
                filterCat === f.key
                  ? 'bg-[#D4AF37]/15 text-[#F3DC99] border-[#D4AF37]/40'
                  : 'bg-[#141821] text-[#A1A1AA] border-white/[0.06] hover:text-[#F8FAFC]'
              }`}
            >
              {f.label}
            </button>
          ))}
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
            placeholder="Cari nama, grup, atau Kode Sistem..."
            className="luxury-input w-full pl-9 pr-3 py-2 rounded-xl text-xs"
          />
        </div>
      </div>

      <div className="bg-[#0E1117] rounded-2xl border border-white/[0.08] overflow-x-auto shadow-[var(--shadow-luxury-card)]">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#141821] border-b border-white/[0.08] text-[#A1A1AA] uppercase">
            <tr>
              <th className="py-3 px-3 w-24">Urutan</th>
              <th className="py-3 px-3 min-w-[230px]">Nama Titik / Mesin &amp; Kode Sistem</th>
              <th className="py-3 px-3 min-w-[210px]">Grup / Area, Kategori &amp; Satuan</th>
              <th className="py-3 px-3">Min</th>
              <th className="py-3 px-3">Max</th>
              <th className="py-3 px-3">Margin (±)</th>
              <th className="py-3 px-3 text-center">Aktif</th>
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
                    isDragging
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

                  {/* Editable Nama Titik + Sub-label Jelas + Kode Sistem / ID Titik */}
                  <td className="py-2.5 px-3 space-y-1.5 align-top">
                    <input
                      type="text"
                      value={it.name}
                      onChange={(e) => updateDraft(it.id, { name: e.target.value })}
                      aria-label={`Nama titik ${it.code}`}
                      className="luxury-input w-full px-2.5 py-1.5 rounded-lg font-semibold text-xs text-[#F8FAFC]"
                    />
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      <span className="text-[#CBD5E1]">
                        {it.group_name}
                        {it.unit ? ` · ${it.unit}` : ''}
                      </span>
                      <span className="text-white/[0.15]">|</span>
                      {isEditingCode ? (
                        <div className="inline-flex items-center gap-1">
                          <span className="text-[#A1A1AA]">Kode Sistem:</span>
                          <input
                            type="text"
                            value={effectiveCode}
                            onChange={(e) =>
                              setCodeDraftById((prev) => ({
                                ...prev,
                                [it.id]: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''),
                              }))
                            }
                            className="luxury-input w-32 px-1.5 py-0.5 rounded font-mono text-[10px] text-[#F3DC99]"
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
                          <span>Kode Sistem / ID Titik:</span>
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

                  {/* Editable Grup / Area, Kategori & Satuan */}
                  <td className="py-2.5 px-3 space-y-1.5 align-top">
                    <input
                      type="text"
                      list="monitoring-group-presets"
                      value={it.group_name}
                      onChange={(e) => updateDraft(it.id, { group_name: e.target.value })}
                      placeholder="Grup / Area..."
                      aria-label={`Grup area ${it.name}`}
                      className="luxury-input w-full px-2.5 py-1 rounded-lg text-xs text-[#E4E4E7]"
                    />
                    <div className="flex items-center gap-1.5">
                      <select
                        value={it.category}
                        onChange={(e) =>
                          updateDraft(it.id, {
                            category: e.target.value as 'suhu' | 'energi',
                          })
                        }
                        aria-label={`Kategori ${it.name}`}
                        className="luxury-input px-2 py-1 rounded-lg text-[10px] font-semibold"
                      >
                        <option value="suhu">Suhu</option>
                        <option value="energi">Energi</option>
                      </select>
                      <input
                        type="text"
                        value={it.unit}
                        onChange={(e) => updateDraft(it.id, { unit: e.target.value })}
                        placeholder="Satuan"
                        aria-label={`Satuan ${it.name}`}
                        className="luxury-input w-16 px-2 py-1 rounded-lg text-[10px] font-mono text-center"
                      />
                      <span className="text-[10px] text-[#71717A] whitespace-nowrap">
                        {it.jenis_shift === 'penuh' ? 'Shift 3' : 'S1–S3'}
                      </span>
                    </div>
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
                      className="accent-[#D4AF37] w-4 h-4 cursor-pointer"
                    />
                  </td>

                  <td className="py-2.5 px-3 text-right align-top">
                    <TactileButton
                      variant={hasEdit ? 'gold' : 'secondary'}
                      disabled={savingId === it.id}
                      onClick={() => handleSaveSingle(it)}
                      className="px-3 py-1.5 text-xs font-bold"
                    >
                      {savingId === it.id ? '...' : 'Simpan'}
                    </TactileButton>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Modal Tambah Titik / Kategori Baru (Dinamis ke Form, WA & PDF) */}
      <DraggableModal
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        title="Tambah Titik Monitoring Baru"
        icon="plus"
        size="md"
      >
        <form onSubmit={handleCreateNewItem} className="space-y-3.5">
          {addError && (
            <div className="p-3 rounded-xl bg-red-500/12 border border-red-500/45 text-xs text-[#FCA5A5] font-semibold">
              {addError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-[#E4E4E7] block mb-1">
                Nama Titik / Mesin *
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
                Kode Sistem / ID Titik
              </label>
              <input
                type="text"
                value={newCode}
                onChange={(e) =>
                  setNewCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))
                }
                placeholder="Otomatis dari nama jika kosong"
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="text-xs font-semibold text-[#E4E4E7] block mb-1">
                Kategori / Grup Area *
              </label>
              <input
                type="text"
                required
                list="monitoring-group-presets"
                value={newGroup}
                onChange={(e) => setNewGroup(e.target.value)}
                placeholder="Pilih / ketik baru"
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-[#E4E4E7] block mb-1">
                Jenis Modul
              </label>
              <select
                value={newCategory}
                onChange={(e) => {
                  const next = e.target.value as 'suhu' | 'energi';
                  setNewCategory(next);
                  if (next === 'suhu' && !newUnit) setNewUnit('°C');
                }}
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
              >
                <option value="suhu">Suhu</option>
                <option value="energi">Energi</option>
              </select>
            </div>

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
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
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

            {newCategory === 'energi' && (
              <div>
                <label className="text-xs font-semibold text-[#E4E4E7] block mb-1">
                  Jadwal Shift
                </label>
                <select
                  value={newJenisShift}
                  onChange={(e) => setNewJenisShift(e.target.value as MonitoringJenisShift)}
                  className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
                >
                  <option value="sebagian">Rutin (Shift 1–3)</option>
                  <option value="penuh">Khusus Shift 3</option>
                </select>
              </div>
            )}

            {newCategory === 'energi' && newTipeInput === 'angka' && (
              <label className="flex items-center gap-2 text-xs text-[#E4E4E7] pt-6 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newKumulatif}
                  onChange={(e) => setNewKumulatif(e.target.checked)}
                  className="accent-[#D4AF37]"
                />
                Meter Kumulatif
              </label>
            )}
          </div>

          {newTipeInput === 'angka' ? (
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="text-xs font-semibold text-[#E4E4E7] block mb-1">
                  Batas Min (Opsional)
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
                  Batas Max (Opsional)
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
              {createItem.isPending ? 'Menyimpan...' : 'Simpan Titik Baru'}
            </TactileButton>
          </div>
        </form>
      </DraggableModal>

      {/* Modal Pengaturan Notifikasi WA (Khusus Super Admin & Admin) */}
      <MonitoringWaSettingsModal
        open={waSettingsOpen}
        onClose={() => setWaSettingsOpen(false)}
      />
    </div>
  );
};
