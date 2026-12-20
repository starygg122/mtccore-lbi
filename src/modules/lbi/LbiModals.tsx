import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { SearchableSelect } from '../../components/ui/SearchableSelect';
import type {
  LbiArea,
  LbiLayoutItemHealth,
  LbiMasterSpec,
  UpsertLbiItemInput,
} from '../../hooks/useLayoutLbiQueries';
import type { Sparepart } from '../../hooks/useCmmsQueries';
import {
  LBI_LAYERS,
  LBI_LAYER_MAP,
  formatNumberId,
  getItemTypeLabel,
  type LbiAreaKey,
  type LbiLayerKey,
} from './lbiConstants';
import { LbiItemSymbol } from './lbiSymbols';
import type { LbiTypographyConfig } from './LbiCanvasSvg';

const FONT_OPTIONS = [
  { value: "'Inter', sans-serif", label: 'Inter (Modern)' },
  { value: "'JetBrains Mono', ui-monospace, monospace", label: 'JetBrains Mono (Kode)' },
  { value: 'Arial, Helvetica, sans-serif', label: 'Arial / Sans' },
  { value: "'Segoe UI', Tahoma, sans-serif", label: 'Segoe UI' },
  { value: 'ui-monospace, Consolas, monospace', label: 'Consolas / Mono' },
];

/* ============================================================================
 * 1. MODAL MULAI MODE MONITORING (Persis Screenshot 2 & LBI_App.html)
 * ============================================================================ */
interface StartMonitoringModalProps {
  open: boolean;
  onClose: () => void;
  areas: LbiArea[];
  initialAreaKey: LbiAreaKey;
  allItems: LbiLayoutItemHealth[];
  initialLayers: LbiLayerKey[];
  onStart: (areaKey: LbiAreaKey, selectedLayers: LbiLayerKey[]) => void;
}

export const StartMonitoringModal: React.FC<StartMonitoringModalProps> = ({
  open,
  onClose,
  areas,
  initialAreaKey,
  allItems,
  initialLayers,
  onStart,
}) => {
  if (!open) return null;
  return (
    <StartMonitoringModalInner
      key={`${initialAreaKey}-${initialLayers.join(',')}`}
      onClose={onClose}
      areas={areas}
      initialAreaKey={initialAreaKey}
      allItems={allItems}
      initialLayers={initialLayers}
      onStart={onStart}
    />
  );
};

const StartMonitoringModalInner: React.FC<Omit<StartMonitoringModalProps, 'open'>> = ({
  onClose,
  areas,
  initialAreaKey,
  allItems,
  initialLayers,
  onStart,
}) => {
  const [areaKey, setAreaKey] = useState<LbiAreaKey>(initialAreaKey);
  const [checkedMap, setCheckedMap] = useState<Record<LbiLayerKey, boolean>>(() => {
    const map = {} as Record<LbiLayerKey, boolean>;
    for (const ly of LBI_LAYERS) {
      map[ly.key] = initialLayers.length > 0 ? initialLayers.includes(ly.key) : true;
    }
    return map;
  });

  const targetArea = useMemo(
    () => areas.find((a) => a.area_key === areaKey) || areas[0] || null,
    [areas, areaKey]
  );

  const countByLayer = useMemo(() => {
    const counts: Record<LbiLayerKey, number> = {
      penerangan: 0,
      emg_lamp: 0,
      cctv: 0,
      panel_listrik: 0,
      ac_unit: 0,
      air_curtain: 0,
    };
    if (!targetArea) return counts;
    for (const it of allItems) {
      if (it.area_id === targetArea.id) {
        counts[it.layer_key] = (counts[it.layer_key] || 0) + 1;
      }
    }
    return counts;
  }, [allItems, targetArea]);

  const selectedLayers = useMemo(
    () => LBI_LAYERS.filter((l) => checkedMap[l.key]).map((l) => l.key),
    [checkedMap]
  );

  const toggleLayer = (k: LbiLayerKey) => {
    setCheckedMap((prev) => ({ ...prev, [k]: !prev[k] }));
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[105] bg-slate-900/45 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-[440px] rounded-2xl bg-slate-50 dark:bg-[#182336] border border-slate-200 dark:border-slate-700/60 shadow-2xl overflow-hidden text-[#0f172a] dark:text-[#f8fafc]">
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-700/60">
          <div>
            <h3 className="text-base font-semibold text-[#0f172a] dark:text-[#f8fafc]">Mulai Mode Monitoring</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] hover:bg-slate-100 dark:hover:bg-white/[0.08] cursor-pointer"
            aria-label="Tutup"
          >
            <FlaticonIcon name="cross-small" size="md" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
          <div>
            <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">Area</p>
            <div className="grid grid-cols-3 gap-2">
              {areas.map((ar) => {
                const active = ar.area_key === areaKey;
                return (
                  <button
                    key={ar.id}
                    type="button"
                    onClick={() => setAreaKey(ar.area_key)}
                    className={`px-2.5 py-2 rounded-full text-xs font-semibold transition-colors cursor-pointer border ${
                      active
                        ? 'bg-[#2563EB] text-white border-[#3B82F6]'
                        : 'bg-white dark:bg-[#182234] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700/60 hover:border-slate-300 dark:hover:border-slate-600'
                    }`}
                  >
                    {ar.title}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">Layer yang dicek</p>
            <div className="space-y-2">
              {LBI_LAYERS.map((ly) => {
                const isOn = checkedMap[ly.key];
                const cnt = countByLayer[ly.key] || 0;
                return (
                  <label
                    key={ly.key}
                    className="flex items-center gap-3 px-3.5 py-2.5 rounded-xl border cursor-pointer transition-colors"
                    style={{
                      borderColor: isOn ? `${ly.accentHex}80` : 'rgba(255,255,255,0.08)',
                      backgroundColor: isOn ? `${ly.accentHex}16` : 'rgba(255,255,255,0.02)',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={isOn}
                      onChange={() => toggleLayer(ly.key)}
                      className="w-4 h-4 rounded accent-[#2563EB] cursor-pointer"
                    />
                    <span
                      className="inline-flex items-center justify-center w-6 h-6"
                      style={{ color: ly.accentHex }}
                    >
                      <FlaticonIcon name={ly.icon} variant="sr" size="md" />
                    </span>
                    <span className="flex-1 text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc]">
                      {ly.label}
                    </span>
                    <span className="text-xs text-[#475569] dark:text-slate-400 tabular-nums">
                      {cnt} titik · {ly.checklist.length} ceklist
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            disabled={selectedLayers.length === 0}
            onClick={() => onStart(areaKey, selectedLayers)}
            className="w-full py-3 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] disabled:opacity-40 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <FlaticonIcon name="clipboard-list-check" variant="sr" size="sm" />
            <span>Mulai Keliling</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

/* ============================================================================
 * 2. MODAL MASTER DATA JENIS LAMPU & REKAPITULASI POPULASI STOK (Screenshot 3)
 * ============================================================================ */
interface EditableSpecRow {
  localId: string;
  id?: string;
  spec_code: string;
  layer_key: LbiLayerKey;
  name: string;
  brand: string;
  watt: string;
  item_type: string;
  target_hours: number;
  kode_part: string;
  sparepart_id: string | null;
}

interface MasterSpecPopulationModalProps {
  open: boolean;
  onClose: () => void;
  canEdit: boolean;
  activeArea: LbiArea | null;
  allItems: LbiLayoutItemHealth[];
  masterSpecs: LbiMasterSpec[];
  spareparts: Sparepart[];
  onSaveBatch: (
    rows: EditableSpecRow[],
    deletedIds: string[]
  ) => Promise<void>;
  onImportJson?: (payload: Record<string, unknown>, replaceExisting: boolean) => Promise<void>;
  saving?: boolean;
  importing?: boolean;
}

export const MasterSpecPopulationModal: React.FC<MasterSpecPopulationModalProps> = ({
  open,
  onClose,
  canEdit,
  activeArea,
  allItems,
  masterSpecs,
  spareparts,
  onSaveBatch,
  onImportJson,
  saving = false,
  importing = false,
}) => {
  if (!open) return null;
  return (
    <MasterSpecPopulationModalInner
      key={`master-${masterSpecs.length}-${activeArea?.id || 'none'}`}
      onClose={onClose}
      canEdit={canEdit}
      activeArea={activeArea}
      allItems={allItems}
      masterSpecs={masterSpecs}
      spareparts={spareparts}
      onSaveBatch={onSaveBatch}
      onImportJson={onImportJson}
      saving={saving}
      importing={importing}
    />
  );
};

const MasterSpecPopulationModalInner: React.FC<
  Omit<MasterSpecPopulationModalProps, 'open'>
> = ({
  onClose,
  canEdit,
  activeArea,
  allItems,
  masterSpecs,
  spareparts,
  onSaveBatch,
  onImportJson,
  saving,
  importing,
}) => {
  const [activeTab, setActiveTab] = useState<'master' | 'import'>('master');
  const [popScope, setPopScope] = useState<'area' | 'all'>('area');
  const [layerTab, setLayerTab] = useState<LbiLayerKey>('penerangan');
  const [rows, setRows] = useState<EditableSpecRow[]>(() =>
    masterSpecs.map((m) => ({
      localId: m.id,
      id: m.id,
      spec_code: m.spec_code,
      layer_key: m.layer_key,
      name: m.name,
      brand: m.brand || '',
      watt: m.watt || '',
      item_type: m.item_type,
      target_hours: Number(m.target_hours) || 12000,
      kode_part: m.kode_part || '',
      sparepart_id: m.sparepart_id || null,
    }))
  );
  const [deletedIds, setDeletedIds] = useState<string[]>([]);

  // Import JSON state
  const [parsedJson, setParsedJson] = useState<{
    raw: Record<string, unknown>;
    specsCount: number;
    shapesCount: number;
    roomsCount: number;
    itemsCount: number;
  } | null>(null);
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [importError, setImportError] = useState('');

  // Rekap Populasi berdasarkan Merk + Watt (persis Screenshot 3)
  const populationCards = useMemo(() => {
    const scopedItems = allItems.filter((it) => {
      if (it.layer_key !== layerTab) return false;
      if (popScope === 'area' && activeArea && it.area_id !== activeArea.id) return false;
      return true;
    });
    const map = new Map<string, { brand: string; watt: string; count: number }>();
    for (const it of scopedItems) {
      const brand = (it.brand || 'Tanpa Merk').trim();
      const watt = (it.watt || it.model || '-').trim();
      const key = `${brand}__${watt}`;
      const cur = map.get(key) || { brand, watt, count: 0 };
      cur.count += Math.max(1, Number(it.pcs) || 1);
      map.set(key, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }, [allItems, layerTab, popScope, activeArea]);

  const filteredRows = useMemo(
    () => rows.filter((r) => r.layer_key === layerTab),
    [rows, layerTab]
  );

  const layerTypes = LBI_LAYER_MAP[layerTab]?.itemTypes || [];

  const handleAddRow = () => {
    const defaultType = layerTypes[0]?.value || 'tl_h';
    const uid = `new_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setRows((prev) => [
      ...prev,
      {
        localId: uid,
        spec_code: `SPEC_${layerTab.slice(0, 3).toUpperCase()}_${prev.length + 1}`,
        layer_key: layerTab,
        name: '',
        brand: '',
        watt: '',
        item_type: defaultType,
        target_hours: layerTab === 'ac_unit' || layerTab === 'air_curtain' ? 8760 : 12000,
        kode_part: '',
        sparepart_id: null,
      },
    ]);
  };

  const handleUpdateRow = (localId: string, patch: Partial<EditableSpecRow>) => {
    setRows((prev) =>
      prev.map((r) => {
        if (r.localId !== localId) return r;
        const next = { ...r, ...patch };
        if (patch.kode_part !== undefined) {
          const matchedSp = spareparts.find(
            (sp) =>
              sp.part_code.toLowerCase() === patch.kode_part!.trim().toLowerCase() ||
              (sp.id_item || '').toLowerCase() === patch.kode_part!.trim().toLowerCase()
          );
          next.sparepart_id = matchedSp?.id || null;
        }
        return next;
      })
    );
  };

  const handleRemoveRow = (row: EditableSpecRow) => {
    setRows((prev) => prev.filter((r) => r.localId !== row.localId));
    if (row.id) {
      setDeletedIds((prev) => [...prev, row.id!]);
    }
  };

  const handleFileImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    setImportError('');
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}')) as Record<string, unknown>;
        const specs = Array.isArray(parsed.masterLamps) ? parsed.masterLamps.length : 0;
        const areasObj = (parsed.areas || {}) as Record<string, Record<string, unknown>>;
        let shapesCount = 0;
        let roomsCount = 0;
        let itemsCount = 0;
        for (const a of Object.values(areasObj)) {
          if (Array.isArray(a.shapes)) shapesCount += a.shapes.length;
          if (Array.isArray(a.rooms)) roomsCount += a.rooms.length;
          if (Array.isArray(a.lamps)) itemsCount += a.lamps.length;
          if (Array.isArray(a.items)) itemsCount += a.items.length;
        }
        setParsedJson({ raw: parsed, specsCount: specs, shapesCount, roomsCount, itemsCount });
      } catch {
        setParsedJson(null);
        setImportError('File JSON tidak valid atau struktur tidak dikenali.');
      }
    };
    reader.readAsText(file);
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[105] bg-slate-900/45 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-[1000px] max-h-[88vh] flex flex-col rounded-2xl bg-slate-50 dark:bg-[#182336] border border-slate-200 dark:border-slate-700/60 shadow-2xl overflow-hidden text-[#0f172a] dark:text-[#f8fafc]">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-700/60 shrink-0">
          <div>
            <h3 className="text-base font-semibold text-[#0f172a] dark:text-[#f8fafc]">
              Master Data Jenis Lampu &amp; Rekapitulasi Populasi Stok
            </h3>
          </div>
          <div className="flex items-center gap-2">
            {canEdit && onImportJson && (
              <div className="flex items-center bg-slate-100 dark:bg-[#0A0D13] border border-slate-200 dark:border-slate-700/60 rounded-xl p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setActiveTab('master')}
                  className={`px-3 py-1 rounded-lg font-medium cursor-pointer ${
                    activeTab === 'master'
                      ? 'bg-white dark:bg-[#182234] text-amber-800 dark:text-amber-300'
                      : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                  }`}
                >
                  Master &amp; Populasi
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('import')}
                  className={`px-3 py-1 rounded-lg font-medium cursor-pointer ${
                    activeTab === 'import'
                      ? 'bg-white dark:bg-[#182234] text-amber-800 dark:text-amber-300'
                      : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                  }`}
                >
                  Impor JSON Denah
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] hover:bg-slate-100 dark:hover:bg-white/[0.08] cursor-pointer"
              aria-label="Tutup"
            >
              <FlaticonIcon name="cross-small" size="md" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {activeTab === 'master' ? (
            <>
              {/* Filter Layer */}
              <div className="flex flex-wrap items-center gap-1.5">
                {LBI_LAYERS.map((ly) => (
                  <button
                    key={ly.key}
                    type="button"
                    onClick={() => setLayerTab(ly.key)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                      layerTab === ly.key
                        ? 'bg-white dark:bg-[#182234] text-amber-800 dark:text-amber-300 border-amber-400/60 dark:border-[#f59e0b]/40'
                        : 'bg-white dark:bg-[#152033] text-[#475569] dark:text-slate-400 border-slate-200 dark:border-slate-700/60 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                    }`}
                  >
                    <FlaticonIcon name={ly.icon} variant={layerTab === ly.key ? 'sr' : 'rr'} size="xs" />
                    <span>{ly.label}</span>
                  </button>
                ))}
              </div>

              {/* POPULASI AKTIF */}
              <section className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold tracking-wide uppercase text-[#0f172a] dark:text-[#f8fafc]">
                    Populasi {LBI_LAYER_MAP[layerTab].label} Aktif
                  </h4>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPopScope('area')}
                      className={`px-3 py-1 rounded-full text-xs font-semibold border cursor-pointer ${
                        popScope === 'area'
                          ? 'bg-[#2563EB] text-white border-[#3B82F6]'
                          : 'bg-white dark:bg-[#182234] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700/60'
                      }`}
                    >
                      {activeArea?.title || 'Area Aktif'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPopScope('all')}
                      className={`px-3 py-1 rounded-full text-xs font-semibold border cursor-pointer ${
                        popScope === 'all'
                          ? 'bg-[#2563EB] text-white border-[#3B82F6]'
                          : 'bg-white dark:bg-[#182234] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700/60'
                      }`}
                    >
                      Semua 3 Area
                    </button>
                  </div>
                </div>

                {populationCards.length === 0 ? (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#0b1220] px-4 py-5 text-center text-xs text-slate-500 dark:text-slate-400">
                    Belum ada titik pada layer {LBI_LAYER_MAP[layerTab].label} di cakupan ini.
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {populationCards.map((card) => (
                      <div
                        key={`${card.brand}-${card.watt}`}
                        className="rounded-xl border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#152033] px-3.5 py-2.5 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">
                            {card.brand}
                          </p>
                          <p className="text-xs font-mono font-semibold text-blue-700 dark:text-blue-300 truncate">
                            {card.watt}
                          </p>
                        </div>
                        <span className="shrink-0 text-base font-bold font-mono tabular-nums px-2.5 py-1 rounded-lg bg-white dark:bg-[#182234] border border-slate-200 dark:border-slate-700/60 text-[#0f172a] dark:text-[#f8fafc]">
                          {formatNumberId(card.count)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* KATALOG MASTER SPESIFIKASI */}
              <section className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold tracking-wide uppercase text-[#0f172a] dark:text-[#f8fafc]">
                    Katalog Master Spesifikasi {LBI_LAYER_MAP[layerTab].label}
                  </h4>
                  {canEdit && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleAddRow}
                        className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-[#182234] hover:bg-slate-100 dark:hover:bg-[#222836] border border-slate-200 dark:border-slate-700/60 text-[#0f172a] dark:text-[#f8fafc] cursor-pointer"
                      >
                        + Spesifikasi
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void onSaveBatch(rows, deletedIds)}
                        className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#059669] hover:bg-[#047857] disabled:opacity-50 text-white cursor-pointer"
                      >
                        {saving ? 'Menyimpan...' : 'Simpan Master'}
                      </button>
                    </div>
                  )}
                </div>

                <datalist id="lbi-master-spareparts-list">
                  {spareparts.map((sp) => (
                    <option
                      key={sp.id}
                      value={sp.part_code}
                      label={`${sp.part_name} (Stok: ${sp.current_stock} ${sp.unit})`}
                    />
                  ))}
                </datalist>

                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#0b1220]">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-700/60 text-[10.5px] uppercase tracking-wider text-[#475569] dark:text-slate-400 bg-white dark:bg-[#152033]">
                        <th className="px-2.5 py-2 text-left">Nama / Tipe</th>
                        <th className="px-2.5 py-2 text-left">Merk</th>
                        <th className="px-2.5 py-2 text-left">Watt / Kapasitas</th>
                        <th className="px-2.5 py-2 text-left">Simbol</th>
                        <th className="px-2.5 py-2 text-left">Target Usia (Jam)</th>
                        <th className="px-2.5 py-2 text-left">Kode Part Gudangku</th>
                        {canEdit && <th className="px-2 py-2 w-10" />}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
                      {filteredRows.length === 0 ? (
                        <tr>
                          <td
                            colSpan={canEdit ? 7 : 6}
                            className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400"
                          >
                            Belum ada master spesifikasi untuk layer ini.
                          </td>
                        </tr>
                      ) : (
                        filteredRows.map((row) => (
                          <tr key={row.localId} className="hover:bg-slate-50 dark:hover:bg-white/[0.02]">
                            {canEdit ? (
                              <>
                                <td className="p-1.5 min-w-[180px]">
                                  <input
                                    type="text"
                                    value={row.name}
                                    onChange={(e) =>
                                      handleUpdateRow(row.localId, { name: e.target.value })
                                    }
                                    placeholder="Nama spesifikasi"
                                    className="luxury-input w-full rounded-lg px-2.5 py-1.5 text-xs"
                                  />
                                </td>
                                <td className="p-1.5 w-28">
                                  <input
                                    type="text"
                                    value={row.brand}
                                    onChange={(e) =>
                                      handleUpdateRow(row.localId, { brand: e.target.value })
                                    }
                                    placeholder="Merk"
                                    className="luxury-input w-full rounded-lg px-2 py-1.5 text-xs font-semibold"
                                  />
                                </td>
                                <td className="p-1.5 w-24">
                                  <input
                                    type="text"
                                    value={row.watt}
                                    onChange={(e) =>
                                      handleUpdateRow(row.localId, { watt: e.target.value })
                                    }
                                    placeholder="2x18W"
                                    className="luxury-input w-full rounded-lg px-2 py-1.5 text-xs font-mono"
                                  />
                                </td>
                                <td className="p-1.5 min-w-[180px]">
                                  <div className="flex items-center gap-2">
                                    <span className="shrink-0 w-9 h-7 rounded bg-white border border-slate-300 flex items-center justify-center overflow-hidden">
                                      <LbiItemSymbol
                                        itemType={row.item_type}
                                        condition="normal"
                                        scale={0.75}
                                      />
                                    </span>
                                    <SearchableSelect
                                      value={row.item_type}
                                      onChange={(val) =>
                                        handleUpdateRow(row.localId, { item_type: val })
                                      }
                                      className="luxury-input flex-1 rounded-lg px-2 py-1.5 text-xs"
                                    >
                                      {layerTypes.map((t) => (
                                        <option key={t.value} value={t.value}>
                                          {t.label}
                                        </option>
                                      ))}
                                    </SearchableSelect>
                                  </div>
                                </td>
                                <td className="p-1.5 w-28">
                                  <input
                                    type="number"
                                    min={0}
                                    value={row.target_hours}
                                    onChange={(e) =>
                                      handleUpdateRow(row.localId, {
                                        target_hours: Number(e.target.value) || 0,
                                      })
                                    }
                                    className="luxury-input w-full rounded-lg px-2 py-1.5 text-xs font-mono tabular-nums"
                                  />
                                </td>
                                <td className="p-1.5 w-36">
                                  <input
                                    type="text"
                                    list="lbi-master-spareparts-list"
                                    value={row.kode_part}
                                    onChange={(e) =>
                                      handleUpdateRow(row.localId, { kode_part: e.target.value })
                                    }
                                    placeholder="opsional"
                                    className="luxury-input w-full rounded-lg px-2 py-1.5 text-xs font-mono"
                                  />
                                </td>
                                <td className="p-1.5 text-center">
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveRow(row)}
                                    className="w-7 h-7 rounded-lg border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/15 inline-flex items-center justify-center cursor-pointer"
                                    title="Hapus baris"
                                  >
                                    <FlaticonIcon name="trash" size="xs" />
                                  </button>
                                </td>
                              </>
                            ) : (
                              <>
                                <td className="px-2.5 py-2 font-medium text-[#0f172a] dark:text-[#f8fafc]">
                                  {row.name}
                                </td>
                                <td className="px-2.5 py-2 font-semibold text-blue-700 dark:text-blue-300">
                                  {row.brand || '-'}
                                </td>
                                <td className="px-2.5 py-2 font-mono">{row.watt || '-'}</td>
                                <td className="px-2.5 py-2">
                                  <div className="flex items-center gap-2">
                                    <span className="shrink-0 w-9 h-7 rounded bg-white border border-slate-300 flex items-center justify-center">
                                      <LbiItemSymbol
                                        itemType={row.item_type}
                                        condition="normal"
                                        scale={0.75}
                                      />
                                    </span>
                                    <span>{getItemTypeLabel(row.layer_key, row.item_type)}</span>
                                  </div>
                                </td>
                                <td className="px-2.5 py-2 font-mono tabular-nums">
                                  {formatNumberId(row.target_hours)} jam
                                </td>
                                <td className="px-2.5 py-2 font-mono text-[#475569] dark:text-slate-400">
                                  {row.kode_part || '-'}
                                </td>
                              </>
                            )}
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          ) : (
            <div className="space-y-4">
              <div className="rounded-xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 p-4 space-y-3">
                <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  Unggah file <code className="text-amber-800 dark:text-amber-300">lbi_layout_lighting_db.json</code>{' '}
                  untuk menyinkronkan geometri dinding, label ruangan, master lampu, dan seluruh
                  koordinat titik langsung ke Supabase.
                </p>
                <input
                  type="file"
                  accept=".json,application/json"
                  onChange={handleFileImport}
                  className="block w-full text-xs text-slate-700 dark:text-slate-300 file:mr-3 file:py-2 file:px-3.5 file:rounded-lg file:border-0 file:bg-amber-100 dark:file:bg-[#D4AF37]/20 file:text-amber-800 dark:file:text-[#F3DC99] file:font-semibold hover:file:bg-amber-200 dark:hover:file:bg-[#D4AF37]/30 cursor-pointer"
                />
                {importError && <p className="text-xs text-rose-600 dark:text-rose-400">{importError}</p>}

                {parsedJson && (
                  <div className="rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-emerald-500/25 p-3.5 space-y-3">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs tabular-nums">
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block">Master Spek</span>
                        <strong className="text-[#0f172a] dark:text-[#f8fafc]">{parsedJson.specsCount}</strong>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block">Partisi CAD</span>
                        <strong className="text-[#0f172a] dark:text-[#f8fafc]">{parsedJson.shapesCount}</strong>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block">Label Ruang</span>
                        <strong className="text-[#0f172a] dark:text-[#f8fafc]">{parsedJson.roomsCount}</strong>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block">Titik Komponen</span>
                        <strong className="text-amber-800 dark:text-amber-300">{parsedJson.itemsCount}</strong>
                      </div>
                    </div>

                    <label className="flex items-center gap-2 text-xs text-amber-800 dark:text-amber-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={replaceExisting}
                        onChange={(e) => setReplaceExisting(e.target.checked)}
                        className="accent-amber-600 dark:accent-[#f59e0b]"
                      />
                      <span>Ganti seluruh geometri &amp; titik lama sebelum impor (Replace)</span>
                    </label>

                    <TactileButton
                      variant="gold"
                      icon="database"
                      iconSize="sm"
                      disabled={importing}
                      onClick={() => {
                        if (onImportJson) {
                          void onImportJson(parsedJson.raw, replaceExisting);
                        }
                      }}
                      className="px-4 py-2 text-xs"
                    >
                      {importing ? 'Mengimpor ke Supabase...' : 'Jalankan Impor JSON ke Database'}
                    </TactileButton>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};

/* ============================================================================
 * 3. MODAL TIPOGRAFI GLOBAL (Aa)
 * ============================================================================ */
interface TypographyModalProps {
  open: boolean;
  onClose: () => void;
  typography: LbiTypographyConfig;
  onChange: (next: LbiTypographyConfig) => void;
  onUniformRoomFontSizes: () => void;
  onPersist?: (next: LbiTypographyConfig) => Promise<void>;
  saving?: boolean;
}

export const TypographyModal: React.FC<TypographyModalProps> = ({
  open,
  onClose,
  typography,
  onChange,
  onUniformRoomFontSizes,
  onPersist,
  saving = false,
}) => {
  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[105] bg-slate-900/45 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-[460px] rounded-2xl bg-slate-50 dark:bg-[#182336] border border-slate-200 dark:border-slate-700/60 shadow-2xl overflow-hidden text-[#0f172a] dark:text-[#f8fafc]">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-700/60">
          <h3 className="text-sm font-semibold">Tipografi &amp; Ukuran Teks Global</h3>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] hover:bg-slate-100 dark:hover:bg-white/[0.08] cursor-pointer"
          >
            <FlaticonIcon name="cross-small" size="md" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          <div className="space-y-1.5">
            <label className="text-slate-700 dark:text-slate-300 font-medium block">
              Font &amp; ukuran kode titik (global, semua layer)
            </label>
            <div className="grid grid-cols-2 gap-2">
              <SearchableSelect
                value={typography.lampFontFamily}
                onChange={(val) => onChange({ ...typography, lampFontFamily: val })}
                className="luxury-input rounded-lg px-2.5 py-2 text-xs"
              >
                {FONT_OPTIONS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </SearchableSelect>
              <input
                type="number"
                min={6}
                max={20}
                value={typography.lampFontSize}
                onChange={(e) =>
                  onChange({
                    ...typography,
                    lampFontSize: Math.max(6, Math.min(20, Number(e.target.value) || 8)),
                  })
                }
                className="luxury-input rounded-lg px-2.5 py-2 text-xs font-mono tabular-nums"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-slate-700 dark:text-slate-300 font-medium block">
              Font &amp; ukuran nama ruangan (global)
            </label>
            <div className="grid grid-cols-2 gap-2">
              <SearchableSelect
                value={typography.roomFontFamily}
                onChange={(val) => onChange({ ...typography, roomFontFamily: val })}
                className="luxury-input rounded-lg px-2.5 py-2 text-xs"
              >
                {FONT_OPTIONS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </SearchableSelect>
              <input
                type="number"
                min={8}
                max={28}
                value={typography.roomFontSize}
                onChange={(e) =>
                  onChange({
                    ...typography,
                    roomFontSize: Math.max(8, Math.min(28, Number(e.target.value) || 11)),
                  })
                }
                className="luxury-input rounded-lg px-2.5 py-2 text-xs font-mono tabular-nums"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-slate-700 dark:text-slate-300 font-medium">
                Ukuran simbol default (semua titik tanpa ukuran khusus)
              </label>
              <span className="font-mono font-semibold text-amber-800 dark:text-amber-300 tabular-nums">
                {Math.round(typography.symbolScale * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={40}
              max={250}
              step={10}
              value={Math.round(typography.symbolScale * 100)}
              onChange={(e) =>
                onChange({ ...typography, symbolScale: Number(e.target.value) / 100 })
              }
              className="w-full accent-amber-600 dark:accent-[#f59e0b]"
            />
          </div>

          <div className="flex flex-col gap-2 pt-1">
            <button
              type="button"
              onClick={onUniformRoomFontSizes}
              className="w-full py-2 rounded-xl border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#182234] hover:bg-slate-100 dark:hover:bg-[#222836] text-[#0f172a] dark:text-[#f8fafc] font-medium cursor-pointer"
            >
              Seragamkan Semua Teks Ruangan ke Ukuran Global
            </button>
            {onPersist && (
              <TactileButton
                variant="gold"
                icon="disk"
                iconSize="sm"
                disabled={saving}
                onClick={() => void onPersist(typography)}
                className="w-full py-2.5 text-xs"
              >
                {saving ? 'Menyimpan...' : 'Simpan Tipografi ke Database'}
              </TactileButton>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

/* ============================================================================
 * 4. MODAL TAMBAH TITIK BARU (+ Titik)
 * ============================================================================ */
interface AddPointModalProps {
  open: boolean;
  onClose: () => void;
  areaId: string;
  initialLayer: LbiLayerKey;
  initialPos?: { x_pct: number; y_pct: number } | null;
  roomNames: string[];
  masterSpecs: LbiMasterSpec[];
  existingCountByLayer: Record<LbiLayerKey, number>;
  onConfirm: (input: UpsertLbiItemInput) => Promise<void>;
  saving?: boolean;
}

export const AddPointModal: React.FC<AddPointModalProps> = ({
  open,
  onClose,
  areaId,
  initialLayer,
  initialPos,
  roomNames,
  masterSpecs,
  existingCountByLayer,
  onConfirm,
  saving = false,
}) => {
  if (!open) return null;
  return (
    <AddPointModalInner
      key={`${initialLayer}-${initialPos?.x_pct ?? 50}-${initialPos?.y_pct ?? 50}`}
      onClose={onClose}
      areaId={areaId}
      initialLayer={initialLayer}
      initialPos={initialPos}
      roomNames={roomNames}
      masterSpecs={masterSpecs}
      existingCountByLayer={existingCountByLayer}
      onConfirm={onConfirm}
      saving={saving}
    />
  );
};

const AddPointModalInner: React.FC<Omit<AddPointModalProps, 'open'>> = ({
  onClose,
  areaId,
  initialLayer,
  initialPos,
  roomNames,
  masterSpecs,
  existingCountByLayer,
  onConfirm,
  saving,
}) => {
  const [layerKey, setLayerKey] = useState<LbiLayerKey>(initialLayer);
  const layerMeta = LBI_LAYER_MAP[layerKey];
  const prefix =
    layerKey === 'penerangan'
      ? 'LMP'
      : layerKey === 'emg_lamp'
      ? 'EMG'
      : layerKey === 'cctv'
      ? 'CAM'
      : layerKey === 'panel_listrik'
      ? 'PNL'
      : layerKey === 'ac_unit'
      ? 'AC'
      : 'CUR';

  const [itemCode, setItemCode] = useState(
    `${prefix}_${(existingCountByLayer[initialLayer] || 0) + 1}`
  );
  const [roomName, setRoomName] = useState(roomNames[0] || '');
  const [itemType, setItemType] = useState(layerMeta.itemTypes[0]?.value || 'tl_h');
  const [masterSpecId, setMasterSpecId] = useState('');
  const [specName, setSpecName] = useState('');
  const [brand, setBrand] = useState('');
  const [watt, setWatt] = useState('');
  const [targetHours, setTargetHours] = useState(
    initialLayer === 'ac_unit' || initialLayer === 'air_curtain' ? 8760 : 12000
  );
  const [sparepartId, setSparepartId] = useState<string | null>(null);
  const [scalePct, setScalePct] = useState(100);
  const [kapasitas, setKapasitas] = useState(initialLayer === 'ac_unit' ? '2 PK' : '120 cm');
  const [freon, setFreon] = useState(initialLayer === 'ac_unit' ? 'R32' : 'Non-Freon');
  const [jadwalPm, setJadwalPm] = useState('Bulanan');

  const layerMasterSpecs = useMemo(
    () => masterSpecs.filter((m) => m.layer_key === layerKey),
    [masterSpecs, layerKey]
  );

  const handleLayerChange = (nextLayer: LbiLayerKey) => {
    setLayerKey(nextLayer);
    const meta = LBI_LAYER_MAP[nextLayer];
    setItemType(meta.itemTypes[0]?.value || 'tl_h');
    const pfx =
      nextLayer === 'penerangan'
        ? 'LMP'
        : nextLayer === 'emg_lamp'
        ? 'EMG'
        : nextLayer === 'cctv'
        ? 'CAM'
        : nextLayer === 'panel_listrik'
        ? 'PNL'
        : nextLayer === 'ac_unit'
        ? 'AC'
        : 'CUR';
    setItemCode(`${pfx}_${(existingCountByLayer[nextLayer] || 0) + 1}`);
    setMasterSpecId('');
    setTargetHours(nextLayer === 'ac_unit' || nextLayer === 'air_curtain' ? 8760 : 12000);
  };

  const handleApplyMaster = (specId: string) => {
    setMasterSpecId(specId);
    const found = masterSpecs.find((m) => m.id === specId);
    if (!found) return;
    setItemType(found.item_type);
    setSpecName(found.name);
    setBrand(found.brand || '');
    setWatt(found.watt || '');
    setTargetHours(Number(found.target_hours) || 12000);
    setSparepartId(found.sparepart_id || null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!itemCode.trim()) return;
    const extra_props =
      layerKey === 'ac_unit' || layerKey === 'air_curtain'
        ? { kapasitas, freon, jadwal_pm: jadwalPm }
        : layerKey === 'emg_lamp'
        ? {
            backupMinutes: 180,
            batteryLifeMonths: 24,
            batteryDate: new Date().toISOString().slice(0, 10),
          }
        : layerKey === 'panel_listrik'
        ? { ratingA: 100, loadA: 0, voltage: 380, thermoIntervalDays: 90 }
        : {};

    await onConfirm({
      area_id: areaId,
      layer_key: layerKey,
      item_code: itemCode.trim(),
      item_type: itemType,
      room_name: roomName.trim(),
      x_pct: initialPos?.x_pct ?? 50,
      y_pct: initialPos?.y_pct ?? 50,
      rotation: 0,
      scale: scalePct / 100,
      status: 'normal',
      master_spec_id: masterSpecId || null,
      sparepart_id: sparepartId,
      spec_name: specName.trim() || `${brand} ${watt}`.trim(),
      brand: brand.trim(),
      watt: watt.trim(),
      installed_at: new Date().toISOString().slice(0, 10),
      daily_hours: 16,
      target_hours: targetHours,
      pcs: itemType === 'tl_h' || itemType === 'tl_v' ? 2 : 1,
      rusak_pcs: 0,
      extra_props,
    });
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[105] bg-slate-900/45 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-[480px] rounded-2xl bg-slate-50 dark:bg-[#182336] border border-slate-200 dark:border-slate-700/60 shadow-2xl overflow-hidden text-[#0f172a] dark:text-[#f8fafc]"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-700/60">
          <div className="flex items-center gap-2">
            <span style={{ color: layerMeta.accentHex }}>
              <FlaticonIcon name={layerMeta.icon} variant="sr" size="md" />
            </span>
            <h3 className="text-sm font-semibold">Tambah Titik Baru ({layerMeta.label})</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] hover:bg-slate-100 dark:hover:bg-white/[0.08] cursor-pointer"
          >
            <FlaticonIcon name="cross-small" size="md" />
          </button>
        </div>

        <div className="p-5 space-y-3 text-xs max-h-[80vh] overflow-y-auto">
          <div>
            <label className="text-slate-700 dark:text-slate-300 font-medium block mb-1">Layer Komponen</label>
            <SearchableSelect
              value={layerKey}
              onChange={(val) => handleLayerChange(val as LbiLayerKey)}
              className="luxury-input w-full rounded-lg px-2.5 py-2 text-xs"
            >
              {LBI_LAYERS.map((ly) => (
                <option key={ly.key} value={ly.key}>
                  {ly.label}
                </option>
              ))}
            </SearchableSelect>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="text-slate-700 dark:text-slate-300 font-medium block mb-1">ID / Kode</label>
              <input
                type="text"
                required
                value={itemCode}
                onChange={(e) => setItemCode(e.target.value)}
                className="luxury-input w-full rounded-lg px-2.5 py-2 text-xs font-mono font-semibold"
              />
            </div>
            <div>
              <label className="text-slate-700 dark:text-slate-300 font-medium block mb-1">Ruangan</label>
              <input
                type="text"
                list="lbi-add-room-opts"
                value={roomName}
                onChange={(e) => setRoomName(e.target.value)}
                placeholder="Nama ruangan"
                className="luxury-input w-full rounded-lg px-2.5 py-2 text-xs font-semibold"
              />
              <datalist id="lbi-add-room-opts">
                {roomNames.map((rn) => (
                  <option key={rn} value={rn} />
                ))}
              </datalist>
            </div>
          </div>

          {layerMasterSpecs.length > 0 && (
            <div>
              <label className="text-slate-700 dark:text-slate-300 font-medium block mb-1">
                Spesifikasi dari master (opsional)
              </label>
              <SearchableSelect
                value={masterSpecId}
                onChange={(val) => handleApplyMaster(val)}
                className="luxury-input w-full rounded-lg px-2.5 py-2 text-xs"
              >
                <option value="">-- isi manual --</option>
                {layerMasterSpecs.map((m) => (
                  <option key={m.id} value={m.id}>
                    {[m.brand, m.watt].filter(Boolean).join(' ')} - {m.name}
                  </option>
                ))}
              </SearchableSelect>
            </div>
          )}

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="text-slate-700 dark:text-slate-300 font-medium block mb-1">Simbol</label>
              <SearchableSelect
                value={itemType}
                onChange={(val) => setItemType(val)}
                className="luxury-input w-full rounded-lg px-2 py-2 text-xs"
              >
                {layerMeta.itemTypes.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </SearchableSelect>
            </div>
            <div>
              <label className="text-slate-700 dark:text-slate-300 font-medium block mb-1">Merk</label>
              <input
                type="text"
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                placeholder="Philips / Daikin"
                className="luxury-input w-full rounded-lg px-2 py-2 text-xs font-semibold"
              />
            </div>
            <div>
              <label className="text-slate-700 dark:text-slate-300 font-medium block mb-1">Watt / Spek</label>
              <input
                type="text"
                value={watt}
                onChange={(e) => setWatt(e.target.value)}
                placeholder="2x18W"
                className="luxury-input w-full rounded-lg px-2 py-2 text-xs font-mono"
              />
            </div>
          </div>

          {(layerKey === 'ac_unit' || layerKey === 'air_curtain') && (
            <div className="grid grid-cols-3 gap-2 rounded-xl bg-white dark:bg-[#152033] border border-amber-400/60 dark:border-[#f59e0b]/40 p-2.5">
              <div>
                <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">Kapasitas</label>
                <input
                  type="text"
                  value={kapasitas}
                  onChange={(e) => setKapasitas(e.target.value)}
                  className="luxury-input w-full rounded-lg px-2 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">Freon</label>
                <input
                  type="text"
                  value={freon}
                  onChange={(e) => setFreon(e.target.value)}
                  className="luxury-input w-full rounded-lg px-2 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="text-[11px] text-[#475569] dark:text-slate-400 block mb-1">Jadwal PM</label>
                <input
                  type="text"
                  value={jadwalPm}
                  onChange={(e) => setJadwalPm(e.target.value)}
                  className="luxury-input w-full rounded-lg px-2 py-1.5 text-xs"
                />
              </div>
            </div>
          )}

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-slate-700 dark:text-slate-300 font-medium">Ukuran simbol</label>
              <span className="font-mono font-semibold text-amber-800 dark:text-amber-300 tabular-nums">
                {scalePct}%
              </span>
            </div>
            <div className="flex items-center gap-3">
              <input
                type="range"
                min={40}
                max={250}
                step={10}
                value={scalePct}
                onChange={(e) => setScalePct(Number(e.target.value))}
                className="flex-1 accent-amber-600 dark:accent-[#f59e0b]"
              />
              <div className="w-16 h-11 rounded-lg bg-white border border-slate-300 flex items-center justify-center overflow-hidden shrink-0">
                <LbiItemSymbol
                  itemType={itemType}
                  condition="normal"
                  scale={scalePct / 100}
                />
              </div>
            </div>
          </div>

          {initialPos && (
            <p className="text-[11px] text-[#475569] dark:text-slate-400">
              Posisi titik: ({initialPos.x_pct}%, {initialPos.y_pct}%) pada denah.
            </p>
          )}

          <button
            type="submit"
            disabled={saving}
            className="w-full py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
          >
            {saving ? 'Menambahkan...' : 'Tambahkan ke Denah'}
          </button>
        </div>
      </form>
    </div>,
    document.body
  );
};

/* ============================================================================
 * 5. MODAL TAMBAH TEKS / NAMA RUANG (+ Teks/Nama Ruang)
 * ============================================================================ */
interface AddRoomModalProps {
  open: boolean;
  onClose: () => void;
  defaultFontSize: number;
  onConfirm: (name: string, fontSize: number, rotation: number) => void;
}

export const AddRoomModal: React.FC<AddRoomModalProps> = ({
  open,
  onClose,
  defaultFontSize,
  onConfirm,
}) => {
  const [name, setName] = useState('');
  const [fontSize, setFontSize] = useState(defaultFontSize || 11);
  const [rotation, setRotation] = useState(0);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    onConfirm(name.trim().toUpperCase(), fontSize, rotation);
    setName('');
    onClose();
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[105] bg-slate-900/45 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-[400px] rounded-2xl bg-slate-50 dark:bg-[#182336] border border-slate-200 dark:border-slate-700/60 shadow-2xl overflow-hidden text-[#0f172a] dark:text-[#f8fafc]"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-700/60">
          <h3 className="text-sm font-semibold">Tambah Teks / Nama Ruang</h3>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] hover:bg-slate-100 dark:hover:bg-white/[0.08] cursor-pointer"
          >
            <FlaticonIcon name="cross-small" size="md" />
          </button>
        </div>
        <div className="p-5 space-y-3 text-xs">
          <div>
            <label className="text-slate-700 dark:text-slate-300 font-medium block mb-1">Nama Ruangan</label>
            <input
              type="text"
              required
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Misal: PREPARASI SAYUR"
              className="luxury-input w-full rounded-lg px-3 py-2 text-xs font-semibold uppercase"
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="text-slate-700 dark:text-slate-300 font-medium block mb-1">Ukuran Font (px)</label>
              <input
                type="number"
                min={7}
                max={32}
                value={fontSize}
                onChange={(e) => setFontSize(Number(e.target.value) || 11)}
                className="luxury-input w-full rounded-lg px-2.5 py-2 text-xs font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="text-slate-700 dark:text-slate-300 font-medium block mb-1">Orientasi</label>
              <SearchableSelect
                value={rotation}
                onChange={(val) => setRotation(Number(val))}
                className="luxury-input w-full rounded-lg px-2.5 py-2 text-xs"
              >
                <option value={0}>Horizontal (0°)</option>
                <option value={-90}>Vertikal (-90°)</option>
                <option value={90}>Vertikal (90°)</option>
              </SearchableSelect>
            </div>
          </div>
          <button
            type="submit"
            className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold cursor-pointer"
          >
            Tambahkan ke Denah
          </button>
        </div>
      </form>
    </div>,
    document.body
  );
};
