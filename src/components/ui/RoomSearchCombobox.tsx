import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  type MasterBuildingRecord,
  type MasterRoomRecord,
  type RoomLocationType,
  useSaveMasterRoom,
} from '../../hooks/useActivityFr43Queries';
import { fetchPreviewMasterAutoNumber } from '../../hooks/useMasterDatabaseQueries';
import { isAdminOrSuper } from '../../lib/rbac';
import { getErrorMessage } from '../../lib/supabase';
import { useTabStore } from '../../stores/useTabStore';
import {
  calcNextRoomCode,
  normalizeRoomCodeNoDash,
} from '../../lib/masterAutoNumber';
import {
  doesRoomBelongToBuilding,
  filterAndSortRoomsByBuilding,
  getRoomBuildingShortCode,
  getRoomRangeLabel,
} from '../../lib/roomCascading';
import { AutoCodeField } from './AutoCodeField';
import { FlaticonIcon } from './FlaticonIcon';
import { TactileButton } from './MotionPrimitives';

export interface RoomSelectionResult {
  roomId: string | null;
  roomCode: string;
  roomName: string;
}

interface RoomSearchComboboxProps {
  rooms: MasterRoomRecord[];
  buildings?: MasterBuildingRecord[];
  /** Primary relation key: `master_buildings.id` / `master_rooms.parent_building_id` */
  selectedBuildingId?: string | null;
  /** Secondary fallback: short building code (mis. `LBI1`, `LBI2`, `UTL`) */
  selectedBuildingCode?: string;
  /** Label nama gedung untuk hint & modal tambah ruangan cepat */
  selectedBuildingName?: string;
  valueRoomId?: string | null;
  valueRoomCode?: string | null;
  disabled?: boolean;
  placeholder?: string;
  emptyBuildingPlaceholder?: string;
  /** Tampilkan baris info ringkas filter ruangan di bawah input */
  showFilterHint?: boolean;
  /** Aktifkan tombol "+ Tambah Ruangan Baru" (khusus Admin / Super Admin & saat gedung terpilih) */
  allowQuickAdd?: boolean;
  /** Callback opsional saat ruangan baru berhasil dibuat melalui Quick-Add */
  onQuickRoomCreated?: (room: MasterRoomRecord) => void;
  onChange: (selection: RoomSelectionResult) => void;
}

/**
 * Searchable Cascading Combobox Ruangan / Area (Kode RMXX):
 * 1. Terfilter KETAT berdasarkan Gedung terpilih (`parent_building_id` / `building_code`),
 *    tanpa pernah membocorkan ruangan dari gedung lain.
 * 2. Nonaktif (disabled) dengan placeholder "Pilih gedung terlebih dahulu" saat Gedung kosong.
 * 3. Tersortir otomatis secara numerik (natural sort: RM01, RM02, ..., RM09, RM10).
 * 4. Pencarian instan dua arah berdasarkan kode (`RM30`) maupun nama (`Cooking`).
 * 5. Mendukung "+ Tambah Ruangan Baru" tersinkron otomatis ke Gedung terpilih.
 */
export const RoomSearchCombobox: React.FC<RoomSearchComboboxProps> = ({
  rooms,
  buildings = [],
  selectedBuildingId = null,
  selectedBuildingCode = '',
  selectedBuildingName = '',
  valueRoomId = null,
  valueRoomCode = '',
  disabled = false,
  placeholder = 'Cari kode (RM01) atau nama ruangan (Cooking)...',
  emptyBuildingPlaceholder = 'Pilih gedung terlebih dahulu',
  showFilterHint = true,
  allowQuickAdd = false,
  onQuickRoomCreated,
  onChange,
}) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const canQuickAddRoom = allowQuickAdd && isAdminOrSuper(currentUser?.role);
  const saveRoom = useSaveMasterRoom();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightedIdx, setHighlightedIdx] = useState(0);
  const [panelStyle, setPanelStyle] = useState<React.CSSProperties>({});

  // Quick-Add Room Modal state
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickRoomName, setQuickRoomName] = useState('');
  const [quickLocationType, setQuickLocationType] = useState<RoomLocationType>('Ruangan');
  const [quickServerCode, setQuickServerCode] = useState<string | null>(null);
  const [quickError, setQuickError] = useState<string | null>(null);
  const [lastCreatedRoom, setLastCreatedRoom] = useState<MasterRoomRecord | null>(null);

  const normalizedBldgId = useMemo(
    () => (selectedBuildingId || '').trim(),
    [selectedBuildingId]
  );

  const normalizedBldgCode = useMemo(
    () => selectedBuildingCode.trim().toUpperCase().replace(/[^A-Z0-9]+/g, ''),
    [selectedBuildingCode]
  );

  const hasSelectedBuilding = Boolean(
    (normalizedBldgId && normalizedBldgId !== 'all') ||
      (normalizedBldgCode && normalizedBldgCode !== 'ALL')
  );

  const resolvedBuilding = useMemo(() => {
    if (normalizedBldgId) {
      const byId = buildings.find((b) => b.id === normalizedBldgId);
      if (byId) return byId;
    }
    return null;
  }, [buildings, normalizedBldgId]);

  const resolvedBuildingDisplayName = useMemo(() => {
    if (selectedBuildingName.trim()) return selectedBuildingName.trim();
    if (resolvedBuilding?.building_name) return resolvedBuilding.building_name;
    if (normalizedBldgCode) return normalizedBldgCode;
    return '';
  }, [selectedBuildingName, resolvedBuilding, normalizedBldgCode]);

  const isEffectivelyDisabled = disabled || !hasSelectedBuilding;

  // Strict cascading + natural sort (RM01, RM02, ..., RM09, RM10) via useMemo
  const scopedRooms = useMemo(
    () =>
      filterAndSortRoomsByBuilding(rooms, {
        buildingId: normalizedBldgId || null,
        buildingCode: normalizedBldgCode || null,
      }),
    [rooms, normalizedBldgId, normalizedBldgCode]
  );

  const roomRangeLabel = useMemo(() => getRoomRangeLabel(scopedRooms), [scopedRooms]);

  // Mode Edit safe lookup: tetap kenali ruangan lama yang ter-load meski sedang render awal
  const selectedRoom = useMemo(() => {
    if (valueRoomId) {
      const byId = rooms.find((r) => r.id === valueRoomId);
      if (byId) return byId;
      if (lastCreatedRoom && lastCreatedRoom.id === valueRoomId) return lastCreatedRoom;
    }
    const normCode = normalizeRoomCodeNoDash(valueRoomCode);
    if (normCode && normCode !== 'RM00') {
      const byScoped = scopedRooms.find(
        (r) => normalizeRoomCodeNoDash(r.room_code) === normCode
      );
      if (byScoped) return byScoped;
      const byExactScope = rooms.find(
        (r) =>
          normalizeRoomCodeNoDash(r.room_code) === normCode &&
          doesRoomBelongToBuilding(r, {
            buildingId: normalizedBldgId || null,
            buildingCode: normalizedBldgCode || null,
          })
      );
      if (byExactScope) return byExactScope;
    }
    return null;
  }, [rooms, scopedRooms, lastCreatedRoom, valueRoomId, valueRoomCode, normalizedBldgId, normalizedBldgCode]);

  // Instant search by RMXX code or room name (preserving natural sort)
  const filteredRooms = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return scopedRooms;
    const tokens = q.split(/\s+/).filter(Boolean);
    return scopedRooms.filter((r) => {
      const code = normalizeRoomCodeNoDash(r.room_code).toLowerCase();
      const rawCode = (r.room_code || '').toLowerCase();
      const name = (r.room_name || '').toLowerCase();
      const locType = (r.location_type || 'Ruangan').toLowerCase();
      const haystack = `${code} ${rawCode} ${name} ${code} - ${name} ${locType}`;
      return tokens.every((t) => haystack.includes(t));
    });
  }, [scopedRooms, query]);

  const canShowQuickAdd = Boolean(
    canQuickAddRoom &&
      !disabled &&
      normalizedBldgId &&
      !normalizedBldgId.startsWith('fallback-')
  );

  // Preview auto-number untuk Quick-Add Room Modal
  const localQuickNextCode = useMemo(() => {
    if (!quickAddOpen || !normalizedBldgId) return '';
    return calcNextRoomCode(rooms, normalizedBldgId, resolvedBuildingDisplayName);
  }, [quickAddOpen, normalizedBldgId, rooms, resolvedBuildingDisplayName]);

  useEffect(() => {
    if (!quickAddOpen || !normalizedBldgId || normalizedBldgId.startsWith('fallback-')) return;
    let active = true;
    void fetchPreviewMasterAutoNumber('room', normalizedBldgId).then((res) => {
      if (active && res && typeof res.room_code === 'string' && res.room_code) {
        setQuickServerCode(res.room_code);
      }
    });
    return () => {
      active = false;
    };
  }, [quickAddOpen, normalizedBldgId, rooms.length]);

  const effectiveQuickCode = quickServerCode || localQuickNextCode;

  // Tutup dropdown otomatis jika menjadi disabled / gedung dikosongkan
  const effectiveOpen = open && !isEffectivelyDisabled;

  const updatePanelPosition = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const viewportH = window.innerHeight;
    const viewportW = window.innerWidth;
    const margin = 8;

    const spaceBelow = viewportH - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const shouldFlip = spaceBelow < 240 && spaceAbove > spaceBelow;
    const availableSpace = Math.max(150, shouldFlip ? spaceAbove : spaceBelow);
    const maxListHeight = Math.min(256, Math.max(110, availableSpace - 86));

    const width = Math.min(Math.max(rect.width, 240), viewportW - margin * 2);
    let left = rect.left;
    if (left + width > viewportW - margin) {
      left = Math.max(margin, viewportW - margin - width);
    }

    setPanelStyle({
      position: 'fixed',
      left,
      width,
      ...(shouldFlip
        ? { bottom: Math.max(margin, viewportH - rect.top + 4) }
        : { top: Math.max(margin, rect.bottom + 4) }),
      ['--rsc-list-max-h' as string]: `${maxListHeight}px`,
    });
  }, []);

  useLayoutEffect(() => {
    if (!effectiveOpen) return;
    updatePanelPosition();

    const handleScroll = (e: Event) => {
      if (panelRef.current && e.target instanceof Node && panelRef.current.contains(e.target)) {
        return;
      }
      updatePanelPosition();
    };
    const handleResize = () => updatePanelPosition();

    window.addEventListener('resize', handleResize);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [effectiveOpen, updatePanelPosition]);

  useEffect(() => {
    if (!effectiveOpen) return;
    const onOutsideClick = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (containerRef.current?.contains(target)) return;
      if (panelRef.current?.contains(target)) return;
      setOpen(false);
      setQuery('');
    };
    document.addEventListener('mousedown', onOutsideClick, true);
    return () => document.removeEventListener('mousedown', onOutsideClick, true);
  }, [effectiveOpen]);

  // Tangani Escape di Quick-Add modal pada capture phase agar tidak menutup DraggableModal induk
  useEffect(() => {
    if (!quickAddOpen) return;
    const onCaptureKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setQuickAddOpen(false);
      }
    };
    window.addEventListener('keydown', onCaptureKey, true);
    return () => window.removeEventListener('keydown', onCaptureKey, true);
  }, [quickAddOpen]);

  const handleSelectRoom = (room: MasterRoomRecord) => {
    const code = normalizeRoomCodeNoDash(room.room_code);
    onChange({
      roomId: room.id,
      roomCode: code,
      roomName: room.room_name,
    });
    setOpen(false);
    setQuery('');
  };

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    onChange({ roomId: null, roomCode: 'RM00', roomName: '' });
    setQuery('');
  };

  const handleOpenQuickAdd = () => {
    const cleanInitialName = query.trim();
    const looksLikeRoomCode = /^rm-?\d+$/i.test(cleanInitialName);
    setQuickRoomName(looksLikeRoomCode ? '' : cleanInitialName);
    setQuickLocationType('Ruangan');
    setQuickServerCode(null);
    setQuickError(null);
    setOpen(false);
    setQuickAddOpen(true);
  };

  const handleSaveQuickRoom = async () => {
    setQuickError(null);

    const cleanName = quickRoomName.trim();
    if (!normalizedBldgId || normalizedBldgId.startsWith('fallback-')) {
      setQuickError('Gedung induk belum dipilih atau belum tersimpan di Master Gedung.');
      return;
    }
    if (!cleanName) {
      setQuickError(`Nama ${quickLocationType.toLowerCase()} wajib diisi.`);
      return;
    }

    try {
      let finalCode = effectiveQuickCode;
      const fresh = await fetchPreviewMasterAutoNumber('room', normalizedBldgId);
      if (fresh && typeof fresh.room_code === 'string' && fresh.room_code) {
        finalCode = fresh.room_code;
      }

      const saved = await saveRoom.mutateAsync({
        room_code: finalCode,
        room_name: cleanName,
        location_type: quickLocationType,
        parent_building_id: normalizedBldgId,
        is_active: true,
      });

      const resolvedCode = normalizeRoomCodeNoDash(saved?.room_code || finalCode);
      const resolvedId = saved?.id || null;
      const resolvedName = saved?.room_name || cleanName;

      if (saved) {
        setLastCreatedRoom(saved);
        onQuickRoomCreated?.(saved);
      }

      onChange({
        roomId: resolvedId,
        roomCode: resolvedCode,
        roomName: resolvedName,
      });

      setQuery('');
      setQuickAddOpen(false);
    } catch (err: unknown) {
      setQuickError(getErrorMessage(err, 'Gagal menambahkan ruangan baru.'));
    }
  };

  const displayLabel = selectedRoom
    ? `${normalizeRoomCodeNoDash(selectedRoom.room_code)} — ${selectedRoom.room_name}`
    : valueRoomCode && normalizeRoomCodeNoDash(valueRoomCode) !== 'RM00'
      ? normalizeRoomCodeNoDash(valueRoomCode)
      : '';

  const activeCodeBadge = selectedRoom
    ? normalizeRoomCodeNoDash(selectedRoom.room_code)
    : normalizeRoomCodeNoDash(valueRoomCode);

  const safeHighlight =
    filteredRooms.length > 0 ? Math.min(highlightedIdx, filteredRooms.length - 1) : 0;

  return (
    <div ref={containerRef} className="relative">
      <div
        onClick={() => {
          if (isEffectivelyDisabled) return;
          setOpen(true);
          setTimeout(() => inputRef.current?.focus(), 0);
        }}
        className={`luxury-input w-full px-2.5 py-2 rounded-xl text-xs flex items-center gap-2 transition-colors ${
          isEffectivelyDisabled ? 'opacity-60 cursor-not-allowed' : 'cursor-text'
        } ${
          effectiveOpen
            ? 'border-amber-500/70 dark:border-[#f59e0b]/50 ring-2 ring-amber-500/20'
            : ''
        }`}
      >
        <FlaticonIcon
          name={hasSelectedBuilding ? 'search' : 'lock'}
          size="xs"
          className="text-slate-500 dark:text-slate-400 shrink-0"
        />
        <input
          ref={inputRef}
          type="text"
          disabled={isEffectivelyDisabled}
          value={effectiveOpen ? query : displayLabel}
          onFocus={() => {
            if (!isEffectivelyDisabled) {
              setOpen(true);
              setHighlightedIdx(0);
            }
          }}
          onChange={(e) => {
            if (isEffectivelyDisabled) return;
            setQuery(e.target.value);
            setHighlightedIdx(0);
            if (!open) setOpen(true);
          }}
          onKeyDown={(e) => {
            if (!effectiveOpen) return;
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setHighlightedIdx((prev) =>
                filteredRooms.length > 0 ? (prev + 1) % filteredRooms.length : 0
              );
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setHighlightedIdx((prev) =>
                filteredRooms.length > 0
                  ? (prev - 1 + filteredRooms.length) % filteredRooms.length
                  : 0
              );
            } else if (e.key === 'Enter') {
              if (filteredRooms[safeHighlight]) {
                e.preventDefault();
                handleSelectRoom(filteredRooms[safeHighlight]);
              }
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
              setQuery('');
            }
          }}
          placeholder={
            !hasSelectedBuilding
              ? emptyBuildingPlaceholder
              : displayLabel || placeholder
          }
          className="bg-transparent border-0 outline-none flex-1 min-w-0 text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] placeholder:text-slate-500 dark:placeholder:text-slate-400 placeholder:font-normal disabled:cursor-not-allowed"
        />

        {activeCodeBadge && activeCodeBadge !== 'RM00' && (
          <span className="px-1.5 py-0.5 rounded-md bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 font-mono text-[10px] font-bold text-amber-800 dark:text-amber-300 shrink-0">
            {activeCodeBadge}
          </span>
        )}

        {!isEffectivelyDisabled &&
          (selectedRoom || (valueRoomCode && normalizeRoomCodeNoDash(valueRoomCode) !== 'RM00')) && (
            <button
              type="button"
              onClick={handleClear}
              title="Kosongkan ruangan"
              className="text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 p-0.5 cursor-pointer shrink-0 transition-colors"
            >
              <FlaticonIcon name="cross-small" size="xs" />
            </button>
          )}

        <FlaticonIcon
          name={effectiveOpen ? 'angle-small-up' : 'angle-small-down'}
          size="xs"
          className="text-slate-500 dark:text-slate-400 shrink-0"
        />
      </div>

      {/* Subtle Filter Hint (minimalist, mengikuti Dark/Light mode) */}
      {showFilterHint && (
        <div className="mt-1 flex items-center gap-1.5 text-[10px] leading-tight">
          {!hasSelectedBuilding ? (
            <span className="text-slate-500 dark:text-slate-400">
              Pilih gedung terlebih dahulu untuk memuat daftar ruangan
            </span>
          ) : scopedRooms.length > 0 ? (
            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
              <FlaticonIcon name="filter" size="xs" className="shrink-0" />
              <span className="truncate">
                Hanya menampilkan ruangan di {resolvedBuildingDisplayName} ({roomRangeLabel})
              </span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300">
              <FlaticonIcon name="info" size="xs" className="shrink-0" />
              <span className="truncate">
                Belum ada ruangan terdaftar di {resolvedBuildingDisplayName}
              </span>
            </span>
          )}
        </div>
      )}

      {/* Dropdown Portal (anti-clipping di dalam modal / drawer) */}
      {effectiveOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={panelRef}
            style={panelStyle}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
            className="z-[1100] rounded-xl bg-white dark:bg-[#182234] border border-slate-200 dark:border-slate-700/80 shadow-[var(--shadow-luxury-popover)] overflow-hidden flex flex-col"
          >
            {/* Header Info Scope Gedung */}
            <div className="px-3 py-1.5 bg-slate-50 dark:bg-[#111927] border-b border-slate-200 dark:border-slate-700/70 flex items-center justify-between gap-2 text-[10px]">
              <span className="text-slate-600 dark:text-slate-300 font-medium truncate">
                {resolvedBuildingDisplayName
                  ? `${resolvedBuildingDisplayName} · ${filteredRooms.length} ruangan`
                  : `${filteredRooms.length} ruangan`}
              </span>
              {roomRangeLabel && (
                <span className="font-mono text-[10px] text-amber-700 dark:text-amber-300 shrink-0">
                  {roomRangeLabel}
                </span>
              )}
            </div>

            {/* Daftar Ruangan Tersortir Natural */}
            <div
              style={{ maxHeight: 'var(--rsc-list-max-h, 240px)' }}
              className="overflow-y-auto overscroll-contain divide-y divide-slate-100 dark:divide-slate-800/60"
            >
              {filteredRooms.length === 0 ? (
                <div className="px-3 py-5 text-center space-y-2">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {scopedRooms.length === 0
                      ? `Belum ada ruangan yang di-plot pada gedung ${resolvedBuildingDisplayName}.`
                      : `Ruangan "${query.trim()}" tidak ditemukan di ${resolvedBuildingDisplayName}.`}
                  </p>
                  {canShowQuickAdd && (
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleOpenQuickAdd();
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 hover:bg-amber-100 dark:hover:bg-[#f59e0b]/25 text-[11px] font-semibold text-amber-800 dark:text-amber-300 cursor-pointer transition-colors"
                    >
                      <FlaticonIcon name="plus" size="xs" />
                      <span>Tambah Ruangan Baru di {resolvedBuildingDisplayName}</span>
                    </button>
                  )}
                </div>
              ) : (
                filteredRooms.map((room, idx) => {
                  const normCode = normalizeRoomCodeNoDash(room.room_code);
                  const isSelected = selectedRoom?.id === room.id;
                  const isHighlighted = idx === safeHighlight;
                  const shortBldg = getRoomBuildingShortCode(room);
                  return (
                    <button
                      key={room.id}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleSelectRoom(room);
                      }}
                      onMouseEnter={() => setHighlightedIdx(idx)}
                      className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-amber-50 dark:bg-[#f59e0b]/15 text-amber-900 dark:text-amber-200'
                          : isHighlighted
                            ? 'bg-slate-100 dark:bg-[#1e293b] text-[#0f172a] dark:text-[#f8fafc]'
                            : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1e293b]'
                      }`}
                    >
                      <div className="min-w-0 flex items-center gap-2">
                        <span className="font-mono text-[11px] font-bold text-amber-700 dark:text-amber-300 shrink-0 tabular-nums">
                          {normCode}
                        </span>
                        <span className="text-slate-400 dark:text-slate-500 shrink-0">—</span>
                        <span className="text-xs font-medium truncate">{room.room_name}</span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 text-slate-600 dark:text-slate-400">
                          {room.location_type === 'Area' ? 'Area' : 'Ruang'}
                        </span>
                        {shortBldg && !resolvedBuildingDisplayName && (
                          <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                            {shortBldg}
                          </span>
                        )}
                        {isSelected && (
                          <FlaticonIcon
                            name="check"
                            size="xs"
                            className="text-amber-600 dark:text-amber-400 shrink-0"
                          />
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            {/* Sticky Footer Quick-Add "+ Tambah Ruangan Baru" */}
            {canShowQuickAdd && filteredRooms.length > 0 && (
              <div className="px-2.5 py-2 bg-slate-50 dark:bg-[#111927] border-t border-slate-200 dark:border-slate-700/70">
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handleOpenQuickAdd();
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#152033] border border-dashed border-amber-400/70 dark:border-[#f59e0b]/45 hover:bg-amber-50 dark:hover:bg-[#f59e0b]/15 text-[11px] font-semibold text-amber-800 dark:text-amber-300 flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  <FlaticonIcon name="plus" size="xs" />
                  <span>Tambah Ruangan Baru</span>
                </button>
              </div>
            )}
          </div>,
          document.body
        )}

      {/* Modal Tambah Ruangan Cepat (otomatis terisi Gedung yang sedang dipilih) */}
      {quickAddOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="print:hidden no-print fixed inset-0 z-[1150] bg-slate-900/55 dark:bg-black/75 flex items-center justify-center p-3"
            role="dialog"
            aria-modal="true"
            aria-label="Tambah Ruangan Baru"
            onMouseDown={(e) => {
              e.stopPropagation();
              if (e.target === e.currentTarget) setQuickAddOpen(false);
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/80 shadow-[var(--shadow-luxury-popover)] overflow-hidden"
            >
              <div className="px-4 py-3 bg-[#1e3a5f] text-white border-b border-white/15 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <FlaticonIcon name="apps" variant="sr" size="sm" className="shrink-0" />
                  <h4 className="text-xs font-semibold truncate">Tambah Ruangan / Area Baru</h4>
                </div>
                <button
                  type="button"
                  onClick={() => setQuickAddOpen(false)}
                  aria-label="Tutup modal tambah ruangan"
                  className="w-6 h-6 rounded-md bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
                >
                  <FlaticonIcon name="cross-small" size="sm" />
                </button>
              </div>

              <div className="p-4 space-y-3 text-xs bg-[#f8fafc] dark:bg-[#0f172a]">
                {quickError && (
                  <div className="rounded-xl bg-rose-50 dark:bg-rose-500/15 border border-rose-500/35 px-3 py-2 text-[11px] text-rose-700 dark:text-rose-300">
                    {quickError}
                  </div>
                )}

                {/* Gedung terisi otomatis & terkunci sesuai pilihan aktif */}
                <div>
                  <label className="text-[11px] font-medium text-[#475569] dark:text-slate-400 block mb-1">
                    Gedung Induk (Otomatis)
                  </label>
                  <div className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold flex items-center justify-between gap-2 opacity-90">
                    <span className="truncate text-[#0f172a] dark:text-[#f8fafc]">
                      {resolvedBuilding
                        ? `${resolvedBuilding.building_code} — ${resolvedBuilding.building_name}`
                        : resolvedBuildingDisplayName}
                    </span>
                    <FlaticonIcon
                      name="lock"
                      size="xs"
                      className="text-amber-700 dark:text-amber-300 shrink-0"
                    />
                  </div>
                </div>

                <AutoCodeField
                  label="Kode Ruangan / Area (RMXX)"
                  value={effectiveQuickCode}
                  placeholder="Menghitung kode..."
                  leadingIcon="apps"
                  badgeText="Auto"
                />

                <div>
                  <label className="text-[11px] font-medium text-[#475569] dark:text-slate-400 block mb-1">
                    Jenis Lokasi
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {(['Ruangan', 'Area'] as RoomLocationType[]).map((jenis) => {
                      const active = quickLocationType === jenis;
                      return (
                        <button
                          key={jenis}
                          type="button"
                          onClick={() => setQuickLocationType(jenis)}
                          className={`py-1.5 px-3 rounded-xl border text-xs font-semibold cursor-pointer flex items-center justify-center gap-1.5 ${
                            active
                              ? 'bg-amber-50 dark:bg-[#f59e0b]/15 border-amber-400/60 dark:border-[#f59e0b]/40 text-amber-800 dark:text-amber-300'
                              : 'bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400'
                          }`}
                        >
                          <FlaticonIcon
                            name={jenis === 'Ruangan' ? 'apps' : 'map-marker'}
                            variant={active ? 'sr' : 'rr'}
                            size="xs"
                          />
                          <span>{jenis}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="text-[11px] font-medium text-[#475569] dark:text-slate-400 block mb-1">
                    Nama {quickLocationType} *
                  </label>
                  <input
                    type="text"
                    required
                    autoFocus
                    value={quickRoomName}
                    onChange={(e) => setQuickRoomName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        e.stopPropagation();
                        if (!saveRoom.isPending && quickRoomName.trim()) {
                          void handleSaveQuickRoom();
                        }
                      }
                    }}
                    placeholder={
                      quickLocationType === 'Ruangan'
                        ? 'Contoh: Ruang Packing / Office QC'
                        : 'Contoh: Area Cooking / Preparasi'
                    }
                    className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
                  />
                </div>
              </div>

              <div className="px-4 py-2.5 bg-white dark:bg-[#152033] border-t border-slate-200 dark:border-slate-700/70 flex items-center justify-end gap-2">
                <TactileButton
                  type="button"
                  variant="secondary"
                  onClick={() => setQuickAddOpen(false)}
                  className="px-3.5 py-1.5 text-xs"
                >
                  Batal
                </TactileButton>
                <TactileButton
                  type="button"
                  variant="gold"
                  disabled={saveRoom.isPending || !quickRoomName.trim()}
                  onClick={() => void handleSaveQuickRoom()}
                  icon="disk"
                  iconVariant="sr"
                  className="px-4 py-1.5 text-xs"
                >
                  {saveRoom.isPending ? 'Menyimpan...' : 'Simpan & Pilih'}
                </TactileButton>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
