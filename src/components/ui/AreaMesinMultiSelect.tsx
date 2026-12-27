import React, { useEffect, useMemo, useRef, useState } from 'react';
import { compareRoomCodesNatural } from '../../lib/roomCascading';
import { FlaticonIcon } from './FlaticonIcon';

export interface AreaMesinAssetOption {
  id: string;
  code: string;
  name: string;
  gedung: string;
}

export interface AreaMesinBuildingOption {
  id: string;
  code: string;
  name: string;
}

export interface AreaMesinRoomOption {
  id: string;
  code: string;
  name: string;
  locationType?: 'Ruangan' | 'Area';
  buildingName: string;
}

export interface AreaMesinSelectionValue {
  isUniversal: boolean;
  assetIds: string[];
  buildingIds: string[];
  roomIds: string[];
  legacyLabels: string[];
}

interface AreaMesinMultiSelectProps {
  assets: AreaMesinAssetOption[];
  buildings: AreaMesinBuildingOption[];
  rooms: AreaMesinRoomOption[];
  value: AreaMesinSelectionValue;
  onChange: (next: AreaMesinSelectionValue, formattedSummary: string) => void;
  disabled?: boolean;
}

export function buildAreaMesinSummary(
  val: AreaMesinSelectionValue,
  assets: AreaMesinAssetOption[],
  buildings: AreaMesinBuildingOption[],
  rooms: AreaMesinRoomOption[]
): string {
  const parts: string[] = [];
  if (val.isUniversal) {
    parts.push('Semua Mesin / Umum');
  }
  const assetMap = new Map(assets.map((a) => [a.id, a]));
  for (const id of val.assetIds) {
    const a = assetMap.get(id);
    if (a) parts.push(`${a.code} - ${a.name}`);
  }
  const bldgMap = new Map(buildings.map((b) => [b.id, b]));
  for (const id of val.buildingIds) {
    const b = bldgMap.get(id);
    if (b) parts.push(`Gedung ${b.name}`);
  }
  const roomMap = new Map(rooms.map((r) => [r.id, r]));
  for (const id of val.roomIds) {
    const r = roomMap.get(id);
    if (r) parts.push(`${r.buildingName} / ${r.code} - ${r.name}`);
  }
  for (const leg of val.legacyLabels) {
    if (leg.trim()) parts.push(leg.trim());
  }
  return parts.join(', ');
}

export function hydrateAreaMesinSelection(
  rawAreaMesin: string | undefined | null,
  assetIds: string[] | undefined | null,
  buildingIds: string[] | undefined | null,
  roomIds: string[] | undefined | null,
  assets: AreaMesinAssetOption[],
  buildings: AreaMesinBuildingOption[],
  rooms: AreaMesinRoomOption[]
): AreaMesinSelectionValue {
  const nextAssets = new Set<string>(assetIds || []);
  const nextBuildings = new Set<string>(buildingIds || []);
  const nextRooms = new Set<string>(roomIds || []);
  const legacyLabels: string[] = [];
  let isUniversal = false;

  const raw = (rawAreaMesin || '').trim();
  if (raw && nextAssets.size === 0 && nextBuildings.size === 0 && nextRooms.size === 0) {
    const tokens = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    for (const token of tokens) {
      const lower = token.toLowerCase();
      if (lower === 'semua mesin / umum' || lower === 'semua mesin' || lower === 'umum') {
        isUniversal = true;
        continue;
      }
      const matchedAsset = assets.find(
        (a) =>
          a.code.toLowerCase() === lower ||
          `${a.code} - ${a.name}`.toLowerCase() === lower ||
          lower.startsWith(`${a.code.toLowerCase()} -`)
      );
      if (matchedAsset) {
        nextAssets.add(matchedAsset.id);
        continue;
      }
      const matchedBuilding = buildings.find(
        (b) =>
          b.name.toLowerCase() === lower ||
          `gedung ${b.name}`.toLowerCase() === lower
      );
      if (matchedBuilding) {
        nextBuildings.add(matchedBuilding.id);
        continue;
      }
      const matchedRoom = rooms.find(
        (r) =>
          `${r.buildingName} / ${r.code} - ${r.name}`.toLowerCase() === lower ||
          `${r.code} - ${r.name}`.toLowerCase() === lower ||
          r.name.toLowerCase() === lower
      );
      if (matchedRoom) {
        nextRooms.add(matchedRoom.id);
        continue;
      }
      legacyLabels.push(token);
    }
  } else if (raw.toLowerCase().includes('semua mesin / umum')) {
    isUniversal = true;
  }

  return {
    isUniversal,
    assetIds: Array.from(nextAssets),
    buildingIds: Array.from(nextBuildings),
    roomIds: Array.from(nextRooms),
    legacyLabels,
  };
}

export const AreaMesinMultiSelect: React.FC<AreaMesinMultiSelectProps> = ({
  assets,
  buildings,
  rooms,
  value,
  onChange,
  disabled = false,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<'mesin' | 'lokasi'>('mesin');
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  const emit = (next: AreaMesinSelectionValue) => {
    onChange(next, buildAreaMesinSummary(next, assets, buildings, rooms));
  };

  const toggleAsset = (id: string) => {
    const exists = value.assetIds.includes(id);
    emit({
      ...value,
      assetIds: exists ? value.assetIds.filter((x) => x !== id) : [...value.assetIds, id],
    });
  };

  const toggleBuilding = (id: string) => {
    const exists = value.buildingIds.includes(id);
    emit({
      ...value,
      buildingIds: exists ? value.buildingIds.filter((x) => x !== id) : [...value.buildingIds, id],
    });
  };

  const toggleRoom = (id: string) => {
    const exists = value.roomIds.includes(id);
    emit({
      ...value,
      roomIds: exists ? value.roomIds.filter((x) => x !== id) : [...value.roomIds, id],
    });
  };

  const toggleUniversal = () => {
    emit({ ...value, isUniversal: !value.isUniversal });
  };

  const removeLegacy = (label: string) => {
    emit({
      ...value,
      legacyLabels: value.legacyLabels.filter((x) => x !== label),
    });
  };

  const q = query.trim().toLowerCase();

  const filteredAssets = useMemo(() => {
    if (!q) return assets.slice(0, 80);
    return assets
      .filter(
        (a) =>
          a.code.toLowerCase().includes(q) ||
          a.name.toLowerCase().includes(q) ||
          a.gedung.toLowerCase().includes(q)
      )
      .slice(0, 80);
  }, [assets, q]);

  const filteredBuildings = useMemo(() => {
    if (!q) return buildings;
    return buildings.filter(
      (b) => b.name.toLowerCase().includes(q) || b.code.toLowerCase().includes(q)
    );
  }, [buildings, q]);

  const filteredRooms = useMemo(() => {
    const base = !q
      ? rooms
      : rooms.filter(
          (r) =>
            r.code.toLowerCase().includes(q) ||
            r.name.toLowerCase().includes(q) ||
            r.buildingName.toLowerCase().includes(q)
        );
    return [...base].sort((a, b) => {
      const bCmp = a.buildingName.localeCompare(b.buildingName, undefined, {
        numeric: true,
        sensitivity: 'base',
      });
      if (bCmp !== 0) return bCmp;
      return compareRoomCodesNatural(
        { room_code: a.code, room_name: a.name },
        { room_code: b.code, room_name: b.name }
      );
    });
  }, [rooms, q]);

  const chips = useMemo(() => {
    const list: Array<{ key: string; label: string; kind: string; onRemove: () => void }> = [];
    if (value.isUniversal) {
      list.push({
        key: 'univ',
        label: 'Semua Mesin / Umum',
        kind: 'Umum',
        onRemove: toggleUniversal,
      });
    }
    const assetMap = new Map(assets.map((a) => [a.id, a]));
    for (const id of value.assetIds) {
      const a = assetMap.get(id);
      if (a) {
        list.push({
          key: `ast-${id}`,
          label: `${a.code} - ${a.name}`,
          kind: 'Mesin',
          onRemove: () => toggleAsset(id),
        });
      }
    }
    const bldgMap = new Map(buildings.map((b) => [b.id, b]));
    for (const id of value.buildingIds) {
      const b = bldgMap.get(id);
      if (b) {
        list.push({
          key: `bldg-${id}`,
          label: b.name,
          kind: 'Gedung',
          onRemove: () => toggleBuilding(id),
        });
      }
    }
    const roomMap = new Map(rooms.map((r) => [r.id, r]));
    for (const id of value.roomIds) {
      const r = roomMap.get(id);
      if (r) {
        list.push({
          key: `rm-${id}`,
          label: `${r.buildingName} · ${r.code} - ${r.name}`,
          kind: r.locationType === 'Area' ? 'Area' : 'Ruang',
          onRemove: () => toggleRoom(id),
        });
      }
    }
    for (const leg of value.legacyLabels) {
      list.push({
        key: `leg-${leg}`,
        label: leg,
        kind: 'Label',
        onRemove: () => removeLegacy(leg),
      });
    }
    return list;
  }, [value, assets, buildings, rooms]);

  return (
    <div ref={containerRef} className="relative">
      <div
        onClick={() => {
          if (!disabled) setOpen((v) => !v);
        }}
        className={`min-h-[40px] w-full px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-[#0b1220] border text-xs flex flex-wrap items-center gap-1.5 cursor-pointer ${
          open
            ? 'border-amber-400/60 dark:border-[#f59e0b]/40 ring-2 ring-[#D4AF37]/20'
            : 'border-slate-200 dark:border-slate-700/60 hover:border-slate-300 dark:hover:border-slate-600'
        } ${disabled ? 'opacity-60 cursor-not-allowed' : ''}`}
      >
        <FlaticonIcon name="microchip" size="xs" className="text-amber-700 dark:text-amber-300 mr-0.5" />
        {chips.length === 0 ? (
          <span className="text-slate-500 dark:text-slate-400 py-0.5">
            Pilih Equipment/Mesin atau Gedung/Ruangan kompatibel
          </span>
        ) : (
          chips.map((c) => (
            <span
              key={c.key}
              onClick={(e) => e.stopPropagation()}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-amber-400/60 dark:border-[#f59e0b]/40 text-[11px] font-medium text-[#0f172a] dark:text-[#f8fafc]"
            >
              <span className="text-[9px] font-mono text-amber-700 dark:text-amber-300">{c.kind}</span>
              <span className="max-w-[220px] truncate">{c.label}</span>
              {!disabled && (
                <button
                  type="button"
                  onClick={c.onRemove}
                  className="text-[#475569] dark:text-slate-400 hover:text-red-600 dark:hover:text-red-300 cursor-pointer inline-flex items-center"
                >
                  <FlaticonIcon name="cross-small" size="xs" />
                </button>
              )}
            </span>
          ))
        )}
        <span className="ml-auto pl-1 text-[#475569] dark:text-slate-400 inline-flex items-center">
          <FlaticonIcon name="angle-small-down" size="sm" />
        </span>
      </div>

      {open && !disabled && (
        <div className="absolute left-0 right-0 z-40 mt-1.5 rounded-2xl bg-white dark:bg-[#182234] border border-amber-400/60 dark:border-[#f59e0b]/40 shadow-[var(--shadow-luxury-popover)] p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 bg-slate-50 dark:bg-[#0b1220] p-1 rounded-xl border border-slate-200 dark:border-slate-700/60">
              <button
                type="button"
                onClick={() => setTab('mesin')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer flex items-center gap-1.5 ${
                  tab === 'mesin'
                    ? 'bg-amber-50 dark:bg-[#f59e0b]/15 text-amber-800 dark:text-amber-300 border border-amber-400/60 dark:border-[#f59e0b]/40'
                    : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                }`}
              >
                <FlaticonIcon name="microchip" size="xs" />
                <span>Master Mesin ({assets.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setTab('lokasi')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer flex items-center gap-1.5 ${
                  tab === 'lokasi'
                    ? 'bg-amber-50 dark:bg-[#f59e0b]/15 text-amber-800 dark:text-amber-300 border border-amber-400/60 dark:border-[#f59e0b]/40'
                    : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                }`}
              >
                <FlaticonIcon name="map-marker" size="xs" />
                <span>Gedung &amp; Ruangan / Area ({buildings.length + rooms.length})</span>
              </button>
            </div>

            <button
              type="button"
              onClick={toggleUniversal}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer inline-flex items-center gap-1.5 ${
                value.isUniversal
                  ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                  : 'bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
              }`}
            >
              <FlaticonIcon name={value.isUniversal ? 'check-circle' : 'circle'} size="xs" />
              <span>Semua Mesin / Umum</span>
            </button>
          </div>

          <div className="relative">
            <FlaticonIcon
              name="search"
              size="xs"
              className="text-slate-500 dark:text-slate-400 absolute left-3 top-2.5"
            />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                tab === 'mesin'
                  ? 'Cari ID Equipment / Kode Mesin atau Nama Mesin (mis. CH-01, ABF, Mixer)'
                  : 'Cari Gedung atau Ruangan (mis. LBI 1, RM-001)'
              }
              className="luxury-input w-full pl-8 pr-3 py-1.5 rounded-xl text-xs"
            />
          </div>

          <div className="max-h-56 overflow-y-auto space-y-1 pr-1">
            {tab === 'mesin' ? (
              filteredAssets.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-3 text-center">
                  Tidak ditemukan mesin yang cocok.
                </p>
              ) : (
                filteredAssets.map((a) => {
                  const checked = value.assetIds.includes(a.id);
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => toggleAsset(a.id)}
                      className={`w-full px-2.5 py-1.5 rounded-xl text-left text-xs flex items-center justify-between gap-2 cursor-pointer border ${
                        checked
                          ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-[#0f172a] dark:text-[#f8fafc]'
                          : 'bg-white dark:bg-[#152033] border-transparent hover:border-slate-300 dark:hover:border-white/[0.08] text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <div className="min-w-0 flex items-center gap-2">
                        <span className="font-mono font-semibold text-amber-700 dark:text-amber-300 shrink-0">
                          {a.code}
                        </span>
                        <span className="truncate">{a.name}</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[10px] text-slate-500 dark:text-slate-400">{a.gedung}</span>
                        {checked && (
                          <FlaticonIcon
                            name="check-circle"
                            variant="sr"
                            size="xs"
                            className="text-amber-700 dark:text-amber-300"
                          />
                        )}
                      </div>
                    </button>
                  );
                })
              )
            ) : (
              <>
                {filteredBuildings.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-[10px] font-semibold text-amber-700 dark:text-amber-300 px-1 pt-1">
                      Master Gedung
                    </p>
                    {filteredBuildings.map((b) => {
                      const checked = value.buildingIds.includes(b.id);
                      return (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => toggleBuilding(b.id)}
                          className={`w-full px-2.5 py-1.5 rounded-xl text-left text-xs flex items-center justify-between gap-2 cursor-pointer border ${
                            checked
                              ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-[#0f172a] dark:text-[#f8fafc]'
                              : 'bg-white dark:bg-[#152033] border-transparent hover:border-slate-300 dark:hover:border-white/[0.08] text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                              {b.code}
                            </span>
                            <span>{b.name}</span>
                          </div>
                          {checked && (
                            <FlaticonIcon
                              name="check-circle"
                              variant="sr"
                              size="xs"
                              className="text-amber-700 dark:text-amber-300"
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="space-y-1 pt-1">
                  <p className="text-[10px] font-semibold text-amber-700 dark:text-amber-300 px-1">
                    Master Ruangan / Area
                  </p>
                  {filteredRooms.length === 0 ? (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 px-2 py-2">
                      Belum ada ruangan/area terdaftar atau tidak cocok dengan kata kunci.
                    </p>
                  ) : (
                    filteredRooms.map((r) => {
                      const checked = value.roomIds.includes(r.id);
                      return (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => toggleRoom(r.id)}
                          className={`w-full px-2.5 py-1.5 rounded-xl text-left text-xs flex items-center justify-between gap-2 cursor-pointer border ${
                            checked
                              ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-[#0f172a] dark:text-[#f8fafc]'
                              : 'bg-white dark:bg-[#152033] border-transparent hover:border-slate-300 dark:hover:border-white/[0.08] text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          <div className="min-w-0 flex items-center gap-2">
                            <span className="font-mono text-[11px] font-semibold text-amber-700 dark:text-amber-300 shrink-0">
                              {r.code}
                            </span>
                            <span className="text-[10px] text-[#475569] dark:text-slate-400 shrink-0">
                              [{r.locationType === 'Area' ? 'Area' : 'Ruangan'}]
                            </span>
                            <span className="truncate">{r.name}</span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="text-[10px] text-slate-500 dark:text-slate-400">{r.buildingName}</span>
                            {checked && (
                              <FlaticonIcon
                                name="check-circle"
                                variant="sr"
                                size="xs"
                                className="text-amber-700 dark:text-amber-300"
                              />
                            )}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
