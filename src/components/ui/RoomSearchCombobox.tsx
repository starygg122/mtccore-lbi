import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { MasterRoomRecord } from '../../hooks/useActivityFr43Queries';
import {
  deriveBuildingShortCode,
  normalizeRoomCodeNoDash,
} from '../../lib/masterAutoNumber';
import { FlaticonIcon } from './FlaticonIcon';

export interface RoomSelectionResult {
  roomId: string | null;
  roomCode: string;
  roomName: string;
}

interface RoomSearchComboboxProps {
  rooms: MasterRoomRecord[];
  selectedBuildingCode?: string;
  valueRoomId?: string | null;
  valueRoomCode?: string | null;
  disabled?: boolean;
  placeholder?: string;
  onChange: (selection: RoomSelectionResult) => void;
}

function getRoomBuildingCode(room: MasterRoomRecord): string {
  if (room.building_code && room.building_code.trim()) {
    return room.building_code.trim().toUpperCase();
  }
  const bName = room.master_buildings?.building_name || room.master_areas?.gedung || '';
  return deriveBuildingShortCode(bName);
}

/**
 * Searchable Combobox Ruangan (Dua Arah: ketik "Cooking" atau "RM01" -> "RM01 - Cooking").
 * Menampilkan label lengkap di form, sementara nilai kode yang dimasukkan ke ID Equipment hanya `RMXX`.
 */
export const RoomSearchCombobox: React.FC<RoomSearchComboboxProps> = ({
  rooms,
  selectedBuildingCode = '',
  valueRoomId = null,
  valueRoomCode = '',
  disabled = false,
  placeholder = 'Cari kode (RM01) atau nama ruangan (Cooking)...',
  onChange,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [showAllBuildings, setShowAllBuildings] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(0);

  const normalizedBldg = useMemo(
    () => selectedBuildingCode.trim().toUpperCase().replace(/[^A-Z0-9]+/g, ''),
    [selectedBuildingCode]
  );

  const activeRooms = useMemo(
    () => rooms.filter((r) => r.is_active !== false),
    [rooms]
  );

  const scopedRooms = useMemo(() => {
    if (!normalizedBldg || showAllBuildings) return activeRooms;
    const matched = activeRooms.filter((r) => getRoomBuildingCode(r) === normalizedBldg);
    // Jika kode gedung (mis. UTL) belum memiliki ruangan khusus, tampilkan semua agar user tetap bisa memilih
    return matched.length > 0 ? matched : activeRooms;
  }, [activeRooms, normalizedBldg, showAllBuildings]);

  const hasBuildingSpecificRooms = useMemo(() => {
    if (!normalizedBldg) return false;
    return activeRooms.some((r) => getRoomBuildingCode(r) === normalizedBldg);
  }, [activeRooms, normalizedBldg]);

  const selectedRoom = useMemo(() => {
    if (valueRoomId) {
      const byId = rooms.find((r) => r.id === valueRoomId);
      if (byId) return byId;
    }
    const normCode = normalizeRoomCodeNoDash(valueRoomCode);
    if (normCode && normCode !== 'RM00') {
      const byBldgAndCode = rooms.find(
        (r) =>
          normalizeRoomCodeNoDash(r.room_code) === normCode &&
          (!normalizedBldg || getRoomBuildingCode(r) === normalizedBldg)
      );
      if (byBldgAndCode) return byBldgAndCode;
      return rooms.find((r) => normalizeRoomCodeNoDash(r.room_code) === normCode) || null;
    }
    return null;
  }, [rooms, valueRoomId, valueRoomCode, normalizedBldg]);

  const filteredRooms = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = !q
      ? scopedRooms
      : scopedRooms.filter((r) => {
          const code = normalizeRoomCodeNoDash(r.room_code).toLowerCase();
          const rawCode = (r.room_code || '').toLowerCase();
          const name = (r.room_name || '').toLowerCase();
          const bName = (
            r.master_buildings?.building_name ||
            r.master_areas?.gedung ||
            ''
          ).toLowerCase();
          const bCode = getRoomBuildingCode(r).toLowerCase();
          const combined = `${code} - ${name}`;
          return (
            code.includes(q) ||
            rawCode.includes(q) ||
            name.includes(q) ||
            combined.includes(q) ||
            bName.includes(q) ||
            bCode.includes(q)
          );
        });
    return [...list].sort((a, b) =>
      normalizeRoomCodeNoDash(a.room_code).localeCompare(
        normalizeRoomCodeNoDash(b.room_code),
        undefined,
        { numeric: true }
      )
    );
  }, [scopedRooms, query]);

  useEffect(() => {
    const onOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', onOutsideClick);
    return () => document.removeEventListener('mousedown', onOutsideClick);
  }, []);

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

  const displayLabel = selectedRoom
    ? `${normalizeRoomCodeNoDash(selectedRoom.room_code)} - ${selectedRoom.room_name}`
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
          if (disabled) return;
          setOpen(true);
          setTimeout(() => inputRef.current?.focus(), 0);
        }}
        className={`luxury-input w-full px-2.5 py-1.5 rounded-xl text-xs flex items-center gap-2 transition-colors ${
          disabled ? 'opacity-65 cursor-not-allowed' : 'cursor-text'
        } ${open ? 'border-amber-400/60 dark:border-[#f59e0b]/40 ring-1 ring-[#D4AF37]/25' : ''}`}
      >
        <FlaticonIcon name="search" size="xs" className="text-slate-500 dark:text-slate-400 shrink-0" />
        <input
          ref={inputRef}
          type="text"
          disabled={disabled}
          value={open ? query : displayLabel}
          onFocus={() => {
            if (!disabled) {
              setOpen(true);
              setHighlightedIdx(0);
            }
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setHighlightedIdx(0);
            if (!open) setOpen(true);
          }}
          onKeyDown={(e) => {
            if (!open) return;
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
              setOpen(false);
              setQuery('');
            }
          }}
          placeholder={displayLabel || placeholder}
          className="bg-transparent border-0 outline-none flex-1 min-w-0 text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] placeholder:text-[#71717A] placeholder:font-normal"
        />

        {activeCodeBadge && activeCodeBadge !== 'RM00' && (
          <span className="px-1.5 py-0.5 rounded-md bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/40 font-mono text-[10px] font-bold text-amber-800 dark:text-amber-300 shrink-0">
            {activeCodeBadge}
          </span>
        )}

        {!disabled && (selectedRoom || (valueRoomCode && valueRoomCode !== 'RM00')) && (
          <button
            type="button"
            onClick={handleClear}
            title="Kosongkan ruangan"
            className="text-slate-500 dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc] p-0.5 cursor-pointer shrink-0"
          >
            <FlaticonIcon name="cross-small" size="xs" />
          </button>
        )}

        <FlaticonIcon
          name={open ? 'angle-small-up' : 'angle-small-down'}
          size="xs"
          className="text-slate-500 dark:text-slate-400 shrink-0"
        />
      </div>

      {open && !disabled && (
        <div className="absolute left-0 right-0 mt-1.5 z-50 rounded-xl bg-white dark:bg-[#182234] border border-amber-400/60 dark:border-[#f59e0b]/40 shadow-[var(--shadow-luxury-popover)] overflow-hidden">
          <div className="px-2.5 py-1.5 bg-white dark:bg-[#152033] border-b border-slate-200 dark:border-slate-700/60 flex items-center justify-between gap-2 text-[10px]">
            <span className="text-[#475569] dark:text-slate-400">
              {hasBuildingSpecificRooms && !showAllBuildings
                ? `Ruangan Gedung ${normalizedBldg} (${filteredRooms.length})`
                : `Semua Ruangan (${filteredRooms.length})`}
            </span>
            {hasBuildingSpecificRooms && (
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  setShowAllBuildings((prev) => !prev);
                }}
                className="text-amber-700 dark:text-amber-300 hover:underline font-semibold cursor-pointer"
              >
                {showAllBuildings ? `Filter ${normalizedBldg}` : 'Lihat Semua Gedung'}
              </button>
            )}
          </div>

          <div className="max-h-56 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-700/60">
            {filteredRooms.length === 0 ? (
              <div className="px-3 py-4 text-center text-[11px] text-slate-500 dark:text-slate-400">
                Ruangan &ldquo;{query}&rdquo; tidak ditemukan. Tambah di Database → Ruangan / Area.
              </div>
            ) : (
              filteredRooms.map((room, idx) => {
                const normCode = normalizeRoomCodeNoDash(room.room_code);
                const isSelected = selectedRoom?.id === room.id;
                const isHighlighted = idx === safeHighlight;
                const bCode = getRoomBuildingCode(room);
                const bName =
                  room.master_buildings?.building_name || room.master_areas?.gedung || bCode;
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
                        ? 'bg-amber-50 dark:bg-[#f59e0b]/15 text-amber-800 dark:text-amber-300'
                        : isHighlighted
                        ? 'bg-slate-100/80 dark:bg-white/[0.05] text-[#0f172a] dark:text-[#f8fafc]'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.08]'
                    }`}
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <span className="font-mono text-[11px] font-bold text-amber-700 dark:text-amber-300 shrink-0">
                        {normCode}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400 shrink-0">-</span>
                      <span className="text-xs font-medium truncate">{room.room_name}</span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400">
                        {room.location_type === 'Area' ? 'Area' : 'Ruang'}
                      </span>
                      {(showAllBuildings || !hasBuildingSpecificRooms) && (
                        <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">{bName}</span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
