import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FlaticonIcon } from '../ui/FlaticonIcon';

export interface PmTechnicianOption {
  id: string;
  nama: string;
  subLabel?: string;
  isShiftPic?: boolean;
}

export interface PmSelectedTechnician {
  id: string;
  nama: string;
}

export interface PmTechnicianMultiSelectProps {
  label?: string;
  required?: boolean;
  options: PmTechnicianOption[];
  value: PmSelectedTechnician[];
  onChange: (next: PmSelectedTechnician[]) => void;
  filterMode: 'pic_shift' | 'all_fallback' | 'all_open';
  filterBadgeText: string;
  onEditShiftTeam?: () => void;
  errorText?: string | null;
  disabled?: boolean;
  placeholder?: string;
}

const MOBILE_MQ = '(max-width: 767px)';

function useIsMobileCombo(): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia(MOBILE_MQ).matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(MOBILE_MQ);
    const onChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return isMobile;
}

export const PmTechnicianMultiSelect: React.FC<PmTechnicianMultiSelectProps> = ({
  label = 'Nama Pelaksana / Teknisi',
  required = true,
  options,
  value,
  onChange,
  filterMode,
  filterBadgeText,
  onEditShiftTeam,
  errorText,
  disabled = false,
  placeholder = 'Cari & pilih 1 atau lebih teknisi...',
}) => {
  const isMobile = useIsMobileCombo();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [panelStyle, setPanelStyle] = useState<React.CSSProperties>({});
  const [openUpward, setOpenUpward] = useState(false);

  const triggerRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const selectedNameSet = useMemo(
    () => new Set(value.map((v) => v.nama.trim().toLowerCase())),
    [value]
  );

  const filteredOptions = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.nama.toLowerCase().includes(q) ||
        (o.subLabel || '').toLowerCase().includes(q)
    );
  }, [options, search]);

  const updateDesktopPosition = useCallback(() => {
    if (isMobile || !triggerRef.current || typeof window === 'undefined') return;
    const rect = triggerRef.current.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const margin = 10;
    const width = Math.max(rect.width, Math.min(340, viewportW - margin * 2));
    const estHeight = 320;
    const spaceBelow = viewportH - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const shouldFlip = spaceBelow < estHeight && spaceAbove > spaceBelow;

    let left = rect.left;
    if (left + width > viewportW - margin) {
      left = Math.max(margin, viewportW - margin - width);
    }

    setOpenUpward(shouldFlip);
    setPanelStyle({
      position: 'fixed',
      left,
      width,
      ...(shouldFlip
        ? { bottom: Math.max(margin, viewportH - rect.top + 6) }
        : { top: Math.max(margin, rect.bottom + 6) }),
    });
  }, [isMobile]);

  useLayoutEffect(() => {
    if (!open || isMobile) return;
    updateDesktopPosition();
    const onReposition = () => updateDesktopPosition();
    window.addEventListener('resize', onReposition);
    window.addEventListener('scroll', onReposition, true);
    return () => {
      window.removeEventListener('resize', onReposition);
      window.removeEventListener('scroll', onReposition, true);
    };
  }, [open, isMobile, updateDesktopPosition]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => searchInputRef.current?.focus(), 30);
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const toggleOption = (opt: PmTechnicianOption) => {
    if (disabled) return;
    const key = opt.nama.trim().toLowerCase();
    if (selectedNameSet.has(key)) {
      onChange(value.filter((v) => v.nama.trim().toLowerCase() !== key));
    } else {
      onChange([...value, { id: opt.id, nama: opt.nama.trim() }]);
    }
  };

  const removeOne = (nama: string) => {
    if (disabled) return;
    const key = nama.trim().toLowerCase();
    onChange(value.filter((v) => v.nama.trim().toLowerCase() !== key));
  };

  const clearAll = () => {
    if (disabled) return;
    onChange([]);
  };

  const selectAllPicShift = () => {
    if (disabled || options.length === 0) return;
    const seen = new Set<string>();
    const next: PmSelectedTechnician[] = [];
    for (const o of options) {
      const k = o.nama.trim().toLowerCase();
      if (!k || seen.has(k)) continue;
      seen.add(k);
      next.push({ id: o.id, nama: o.nama.trim() });
    }
    onChange(next);
  };

  const badgeClasses =
    filterMode === 'pic_shift'
      ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-400/50 text-emerald-800 dark:text-emerald-300'
      : filterMode === 'all_fallback'
        ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-400/50 text-amber-800 dark:text-amber-300'
        : 'bg-sky-50 dark:bg-sky-500/15 border-sky-400/50 text-sky-800 dark:text-sky-300';

  const renderPanelContent = () => (
    <div className="flex flex-col max-h-[75dvh] sm:max-h-[340px]">
      {/* Search Bar */}
      <div className="p-2.5 bg-slate-100 dark:bg-[#1e293b] border-b border-slate-200 dark:border-slate-700/70 space-y-2 shrink-0">
        <div className="relative">
          <FlaticonIcon
            name="search"
            size="xs"
            className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
          />
          <input
            ref={searchInputRef}
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Ketik nama atau divisi teknisi..."
            className="luxury-input w-full pl-8 pr-8 py-1.5 rounded-lg text-xs"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Hapus pencarian"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
            >
              <FlaticonIcon name="cross-small" size="xs" />
            </button>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 text-[10.5px]">
          <span className={`px-2 py-0.5 rounded-md border font-medium ${badgeClasses}`}>
            {filterBadgeText}
          </span>
          <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
            {value.length} dipilih
          </span>
        </div>
      </div>

      {/* Options List */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80 lenis-scroller">
        {filteredOptions.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
            {search.trim()
              ? `Tidak ada teknisi cocok dengan "${search}".`
              : 'Belum ada daftar teknisi aktif.'}
          </div>
        ) : (
          filteredOptions.map((opt) => {
            const checked = selectedNameSet.has(opt.nama.trim().toLowerCase());
            return (
              <button
                key={`${opt.id || opt.nama}`}
                type="button"
                onClick={() => toggleOption(opt)}
                className={`w-full text-left px-3 py-2 flex items-center gap-2.5 transition-colors cursor-pointer ${
                  checked
                    ? 'bg-amber-50/80 dark:bg-[#f59e0b]/12'
                    : 'bg-white dark:bg-[#152033] hover:bg-slate-50 dark:hover:bg-white/[0.04]'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                    checked
                      ? 'bg-amber-500 dark:bg-[#f59e0b] border-amber-600 dark:border-[#f59e0b] text-white dark:text-[#0f172a]'
                      : 'bg-white dark:bg-[#0b1220] border-slate-300 dark:border-slate-600'
                  }`}
                >
                  {checked && <FlaticonIcon name="check" variant="sr" size="xs" />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-[#0f172a] dark:text-[#f8fafc] truncate">
                    {opt.nama}
                  </p>
                  {opt.subLabel && (
                    <p className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate">
                      {opt.subLabel}
                    </p>
                  )}
                </div>
                {opt.isShiftPic && (
                  <span className="px-1.5 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-400/45 text-[9.5px] font-semibold text-emerald-700 dark:text-emerald-300 shrink-0">
                    PIC Shift
                  </span>
                )}
              </button>
            );
          })
        )}
      </div>

      {/* Footer Actions */}
      <div className="px-3 py-2 bg-slate-100 dark:bg-[#1e293b] border-t border-slate-200 dark:border-slate-700/70 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2">
          {value.length > 0 && (
            <button
              type="button"
              onClick={clearAll}
              className="text-[11px] font-semibold text-rose-700 dark:text-rose-300 hover:underline cursor-pointer"
            >
              Hapus Semua
            </button>
          )}
          {filterMode === 'pic_shift' && options.length > 1 && value.length < options.length && (
            <button
              type="button"
              onClick={selectAllPicShift}
              className="text-[11px] font-semibold text-sky-700 dark:text-[#38bdf8] hover:underline cursor-pointer"
            >
              Pilih Semua PIC ({options.length})
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="px-3 py-1 rounded-lg bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/45 text-[11px] font-semibold text-amber-800 dark:text-amber-300 cursor-pointer"
        >
          Selesai
        </button>
      </div>
    </div>
  );

  return (
    <div className="space-y-1.5">
      {/* Header Label + Filter Badge + Quick Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <label className="text-[11px] font-semibold text-[#475569] dark:text-slate-400">
            {label} {required ? <span className="text-red-600 dark:text-red-400">*</span> : null}
          </label>
          <span className={`px-1.5 py-0.2 rounded-md border text-[10px] font-medium ${badgeClasses}`}>
            {filterBadgeText}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[10.5px]">
          {filterMode === 'pic_shift' && options.length > 1 && value.length < options.length && (
            <button
              type="button"
              disabled={disabled}
              onClick={selectAllPicShift}
              className="font-semibold text-sky-700 dark:text-[#38bdf8] hover:underline cursor-pointer disabled:opacity-40"
            >
              Pilih Semua PIC ({options.length})
            </button>
          )}
          {value.length > 0 && (
            <button
              type="button"
              disabled={disabled}
              onClick={clearAll}
              className="font-semibold text-rose-700 dark:text-rose-300 hover:underline cursor-pointer disabled:opacity-40"
            >
              Hapus Semua
            </button>
          )}
          {onEditShiftTeam && (
            <button
              type="button"
              onClick={onEditShiftTeam}
              className="font-medium text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white underline cursor-pointer"
            >
              Tim Shift
            </button>
          )}
        </div>
      </div>

      {/* Trigger Box dengan Chips / Tags Teknisi Terpilih */}
      <div
        ref={triggerRef}
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        tabIndex={disabled ? -1 : 0}
        onClick={() => {
          if (disabled) return;
          setOpen((v) => !v);
        }}
        onKeyDown={(e) => {
          if (disabled) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpen((v) => !v);
          }
        }}
        className={`luxury-input w-full min-h-[38px] px-2.5 py-1.5 rounded-xl text-xs flex items-center justify-between gap-2 cursor-pointer transition-colors ${
          errorText ? '!border-red-500/70 ring-1 ring-red-500/25' : ''
        } ${disabled ? 'opacity-55 cursor-not-allowed' : ''}`}
      >
        <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-0">
          {value.length === 0 ? (
            <span className="text-slate-400 dark:text-slate-500 px-0.5 truncate">
              {placeholder}
            </span>
          ) : (
            value.map((tech) => (
              <span
                key={tech.nama.toLowerCase()}
                onClick={(e) => e.stopPropagation()}
                className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-lg bg-amber-50 dark:bg-[#f59e0b]/15 border border-amber-400/60 dark:border-[#f59e0b]/45 text-[11px] font-semibold text-amber-900 dark:text-amber-200 max-w-full"
              >
                <span className="truncate">{tech.nama}</span>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={(e) => {
                    e.stopPropagation();
                    removeOne(tech.nama);
                  }}
                  aria-label={`Hapus ${tech.nama}`}
                  className="w-4 h-4 rounded-md hover:bg-amber-200/80 dark:hover:bg-[#f59e0b]/30 text-amber-800 dark:text-amber-300 flex items-center justify-center cursor-pointer shrink-0"
                >
                  <FlaticonIcon name="cross-small" size="xs" />
                </button>
              </span>
            ))
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {value.length > 0 && !disabled && (
            <button
              type="button"
              title="Hapus semua teknisi terpilih"
              aria-label="Hapus semua teknisi terpilih"
              onClick={(e) => {
                e.stopPropagation();
                clearAll();
              }}
              className="p-1 rounded-md text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer"
            >
              <FlaticonIcon name="cross-small" size="xs" />
            </button>
          )}
          <FlaticonIcon
            name={open ? 'angle-small-up' : 'angle-small-down'}
            size="xs"
            className="text-slate-500 dark:text-slate-400"
          />
        </div>
      </div>

      {errorText && (
        <p className="text-[11px] font-semibold text-red-700 dark:text-red-300 flex items-center gap-1.5">
          <FlaticonIcon name="triangle-warning" variant="sr" size="xs" />
          <span>{errorText}</span>
        </p>
      )}

      {open &&
        !disabled &&
        typeof document !== 'undefined' &&
        createPortal(
          isMobile ? (
            <div
              className="fixed inset-0 z-[1100] flex flex-col justify-end"
              onMouseDown={(e) => {
                e.stopPropagation();
                if (e.target === e.currentTarget) setOpen(false);
              }}
              onClick={(e) => {
                e.stopPropagation();
                if (e.target === e.currentTarget) setOpen(false);
              }}
            >
              <div
                className="absolute inset-0 bg-slate-950/60 backdrop-blur-[2px]"
                onClick={() => setOpen(false)}
              />
              <div
                ref={panelRef}
                role="dialog"
                aria-modal="true"
                aria-label={label}
                className="relative z-[1101] w-full rounded-t-2xl bg-white dark:bg-[#152033] border-t border-slate-200 dark:border-slate-700/80 shadow-2xl overflow-hidden pb-[env(safe-area-inset-bottom)]"
              >
                <div className="flex justify-center pt-2 pb-1 bg-slate-100 dark:bg-[#1e293b]">
                  <span className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-600" />
                </div>
                {renderPanelContent()}
              </div>
            </div>
          ) : (
            <div
              ref={panelRef}
              style={panelStyle}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              onWheel={(e) => e.stopPropagation()}
              className={`z-[1100] rounded-xl bg-white dark:bg-[#152033] border border-slate-200 dark:border-slate-700/80 shadow-[var(--shadow-luxury-popover)] overflow-hidden ${
                openUpward ? 'origin-bottom' : 'origin-top'
              }`}
            >
              {renderPanelContent()}
            </div>
          ),
          document.body
        )}
    </div>
  );
};
