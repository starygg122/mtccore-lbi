import React, {
  Children,
  isValidElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { FlaticonIcon } from './FlaticonIcon';

export interface SearchableSelectOption {
  value: string;
  label: string;
  group?: string;
  disabled?: boolean;
  keywords?: string;
}

export interface SearchableSelectProps {
  value?: string | number | null;
  onChange: (value: string) => void;
  options?: SearchableSelectOption[];
  children?: React.ReactNode;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  disabled?: boolean;
  required?: boolean;
  className?: string;
  dropdownClassName?: string;
  id?: string;
  name?: string;
  title?: string;
  'aria-label'?: string;
  autoFocus?: boolean;
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
}

function extractNodeText(node: React.ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractNodeText).join('');
  if (isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractNodeText(node.props.children);
  }
  return '';
}

function parseOptionsFromChildren(
  children: React.ReactNode,
  currentGroup?: string
): SearchableSelectOption[] {
  const result: SearchableSelectOption[] = [];

  Children.forEach(children, (child) => {
    if (!isValidElement(child)) return;

    if (child.type === React.Fragment) {
      const props = child.props as { children?: React.ReactNode };
      result.push(...parseOptionsFromChildren(props.children, currentGroup));
      return;
    }

    if (child.type === 'optgroup') {
      const props = child.props as {
        label?: string;
        disabled?: boolean;
        children?: React.ReactNode;
      };
      const groupLabel = props.label || currentGroup;
      const groupOpts = parseOptionsFromChildren(props.children, groupLabel);
      if (props.disabled) {
        groupOpts.forEach((opt) => {
          opt.disabled = true;
        });
      }
      result.push(...groupOpts);
      return;
    }

    if (child.type === 'option') {
      const props = child.props as {
        value?: string | number;
        disabled?: boolean;
        children?: React.ReactNode;
      };
      const label = extractNodeText(props.children).trim();
      const val =
        props.value !== undefined && props.value !== null
          ? String(props.value)
          : label;
      result.push({
        value: val,
        label: label || val,
        group: currentGroup,
        disabled: Boolean(props.disabled),
      });
    }
  });

  return result;
}

const MAX_INITIAL_VISIBLE = 250;

/**
 * Reusable Global Searchable Combobox (Search + Scroll) untuk MTC Core.
 * - Klik/fokus langsung menampilkan daftar lengkap yang bisa di-scroll smooth.
 * - Input pencarian auto-focus di dalam panel (case-insensitive substring & multi-kata).
 * - Portal ke document.body (z-[200]) + auto-flip ke atas agar tidak pernah terpotong modal/tabel.
 * - Mendukung keyboard (ArrowUp, ArrowDown, Enter, Escape) dan outside click.
 * - Mendukung `options` prop maupun `<option>`/`<optgroup>` children secara mulus.
 */
export const SearchableSelect: React.FC<SearchableSelectProps> = ({
  value,
  onChange,
  options,
  children,
  placeholder = 'Pilih...',
  searchPlaceholder = 'Cari...',
  emptyText = 'Tidak ditemukan',
  disabled = false,
  required = false,
  className = '',
  dropdownClassName = '',
  id,
  name,
  title,
  'aria-label': ariaLabel,
  autoFocus = false,
  onClick,
}) => {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [showAllLarge, setShowAllLarge] = useState(false);
  const [panelStyle, setPanelStyle] = useState<React.CSSProperties>({});
  const [openUpward, setOpenUpward] = useState(false);
  const openScrollTargetRef = useRef<number>(-1);

  const stringValue = value !== undefined && value !== null ? String(value) : '';

  const resolvedOptions = useMemo<SearchableSelectOption[]>(() => {
    if (options) return options;
    if (children) return parseOptionsFromChildren(children);
    return [];
  }, [options, children]);

  const selectedOption = useMemo(
    () => resolvedOptions.find((opt) => opt.value === stringValue) ?? null,
    [resolvedOptions, stringValue]
  );

  const filteredOptions = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return resolvedOptions;
    const tokens = trimmed.split(/\s+/).filter(Boolean);
    return resolvedOptions.filter((opt) => {
      const haystack = `${opt.label} ${opt.group ?? ''} ${opt.value} ${opt.keywords ?? ''}`.toLowerCase();
      return tokens.every((tok) => haystack.includes(tok));
    });
  }, [resolvedOptions, query]);

  const visibleOptions = useMemo(() => {
    if (showAllLarge || filteredOptions.length <= MAX_INITIAL_VISIBLE) {
      return filteredOptions;
    }
    return filteredOptions.slice(0, MAX_INITIAL_VISIBLE);
  }, [filteredOptions, showAllLarge]);

  const hiddenCount = filteredOptions.length - visibleOptions.length;

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const viewportH = window.innerHeight;
    const viewportW = window.innerWidth;
    const margin = 8;

    const spaceBelow = viewportH - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const shouldFlip = spaceBelow < 220 && spaceAbove > spaceBelow;
    const availableSpace = Math.max(140, shouldFlip ? spaceAbove : spaceBelow);
    const maxListHeight = Math.min(240, Math.max(100, availableSpace - 52));

    const minMenuWidth = Math.min(Math.max(rect.width, 190), viewportW - margin * 2);
    const maxMenuWidth = Math.min(Math.max(rect.width, 360), viewportW - margin * 2);
    let left = rect.left;
    if (left + minMenuWidth > viewportW - margin) {
      left = Math.max(margin, viewportW - margin - minMenuWidth);
    }

    setOpenUpward(shouldFlip);
    setPanelStyle({
      position: 'fixed',
      left,
      minWidth: minMenuWidth,
      maxWidth: maxMenuWidth,
      width: rect.width >= 190 ? rect.width : undefined,
      ...(shouldFlip
        ? { bottom: Math.max(margin, viewportH - rect.top + 4) }
        : { top: Math.max(margin, rect.bottom + 4) }),
      ['--ss-list-max-h' as string]: `${maxListHeight}px`,
    });
  }, []);

  const closeMenu = useCallback((returnFocus = false) => {
    setOpen(false);
    setQuery('');
    setShowAllLarge(false);
    setHighlightedIndex(-1);
    if (returnFocus) {
      requestAnimationFrame(() => triggerRef.current?.focus());
    }
  }, []);

  const openMenu = useCallback(
    (initialChar = '') => {
      if (disabled) return;
      setQuery(initialChar);
      setShowAllLarge(false);
      if (!initialChar) {
        const selectedIdx = resolvedOptions.findIndex(
          (o) => !o.disabled && o.value === stringValue
        );
        const initialIdx =
          selectedIdx >= 0
            ? selectedIdx
            : resolvedOptions.findIndex((o) => !o.disabled);
        setHighlightedIndex(initialIdx);
        openScrollTargetRef.current = initialIdx;
      } else {
        setHighlightedIndex(-1);
        openScrollTargetRef.current = -1;
      }
      setOpen(true);
    },
    [disabled, resolvedOptions, stringValue]
  );

  // Hitung posisi saat terbuka + saat scroll/resize
  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();

    const handleScroll = (e: Event) => {
      if (panelRef.current && e.target instanceof Node && panelRef.current.contains(e.target)) {
        return;
      }
      updatePosition();
    };
    const handleResize = () => updatePosition();

    window.addEventListener('resize', handleResize);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [open, updatePosition]);

  // Auto-focus search input & scroll ke opsi terpilih saat dibuka
  useEffect(() => {
    if (!open) return;
    const targetIdx = openScrollTargetRef.current;
    const raf = requestAnimationFrame(() => {
      searchInputRef.current?.focus({ preventScroll: true });
      if (targetIdx >= 0) {
        const el = listRef.current?.querySelector<HTMLElement>(
          `[data-ss-idx="${targetIdx}"]`
        );
        el?.scrollIntoView({ block: 'nearest' });
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [open]);

  const effectiveHighlightedIndex = useMemo(() => {
    if (
      highlightedIndex >= 0 &&
      highlightedIndex < visibleOptions.length &&
      !visibleOptions[highlightedIndex]?.disabled
    ) {
      return highlightedIndex;
    }
    return visibleOptions.findIndex((o) => !o.disabled);
  }, [highlightedIndex, visibleOptions]);

  // Outside click
  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (panelRef.current?.contains(target)) return;
      closeMenu(false);
    };
    document.addEventListener('mousedown', handleOutside, true);
    document.addEventListener('touchstart', handleOutside, true);
    return () => {
      document.removeEventListener('mousedown', handleOutside, true);
      document.removeEventListener('touchstart', handleOutside, true);
    };
  }, [open, closeMenu]);

  const selectOption = useCallback(
    (opt: SearchableSelectOption) => {
      if (opt.disabled) return;
      if (opt.value !== stringValue) {
        onChange(opt.value);
      }
      closeMenu(true);
    },
    [onChange, stringValue, closeMenu]
  );

  const moveHighlight = useCallback(
    (dir: 1 | -1) => {
      const len = visibleOptions.length;
      if (len === 0) return;
      let idx = effectiveHighlightedIndex;
      for (let step = 0; step < len; step++) {
        idx = idx < 0 ? (dir === 1 ? 0 : len - 1) : (idx + dir + len) % len;
        if (!visibleOptions[idx].disabled) {
          setHighlightedIndex(idx);
          const el = listRef.current?.querySelector<HTMLElement>(
            `[data-ss-idx="${idx}"]`
          );
          el?.scrollIntoView({ block: 'nearest' });
          return;
        }
      }
    },
    [visibleOptions, effectiveHighlightedIndex]
  );

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (!open) openMenu('');
      return;
    }
    if (e.key === 'Escape' && open) {
      e.preventDefault();
      closeMenu(true);
      return;
    }
    // Ketik langsung saat fokus di tombol trigger
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      openMenu(e.key);
    }
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      moveHighlight(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      moveHighlight(-1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (effectiveHighlightedIndex >= 0 && visibleOptions[effectiveHighlightedIndex]) {
        selectOption(visibleOptions[effectiveHighlightedIndex]);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeMenu(true);
    } else if (e.key === 'Tab') {
      closeMenu(false);
    }
  };

  const displayLabel = selectedOption?.label ?? placeholder;
  const isPlaceholder = !selectedOption || (selectedOption.value === '' && !stringValue);

  // Kelompokkan opsi sambil mempertahankan indeks linear untuk navigasi keyboard
  const groupedRenderItems = useMemo(() => {
    const items: Array<
      | { kind: 'group'; label: string; key: string }
      | { kind: 'option'; option: SearchableSelectOption; flatIdx: number; key: string }
    > = [];
    let lastGroup: string | undefined = undefined;
    visibleOptions.forEach((opt, flatIdx) => {
      if (opt.group && opt.group !== lastGroup) {
        items.push({ kind: 'group', label: opt.group, key: `grp-${flatIdx}-${opt.group}` });
        lastGroup = opt.group;
      } else if (!opt.group && lastGroup !== undefined) {
        lastGroup = undefined;
      }
      items.push({
        kind: 'option',
        option: opt,
        flatIdx,
        key: `opt-${flatIdx}-${opt.value}`,
      });
    });
    return items;
  }, [visibleOptions]);

  const defaultBaseClasses =
    'luxury-input rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-slate-100';

  const sanitizedClassName = className ? className.replace(/\bblock\b/g, '').trim() : '';
  const triggerClasses = sanitizedClassName
    ? `${sanitizedClassName} inline-flex items-center justify-between gap-2 text-left select-none`
    : `${defaultBaseClasses} w-full inline-flex items-center justify-between gap-2 text-left select-none`;

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        autoFocus={autoFocus}
        title={title || displayLabel}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={(e) => {
          onClick?.(e);
          if (open) {
            closeMenu(false);
          } else {
            openMenu('');
          }
        }}
        onKeyDown={handleTriggerKeyDown}
        className={`relative ${triggerClasses} ${
          disabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
        } ${
          open
            ? 'border-amber-500/70 dark:border-amber-400/60 ring-2 ring-amber-500/20'
            : ''
        }`}
      >
        <span
          className={`truncate flex-1 min-w-0 ${
            isPlaceholder ? 'text-slate-500 dark:text-slate-400 font-normal' : ''
          }`}
        >
          {displayLabel}
        </span>
        <FlaticonIcon
          name="angle-small-down"
          size="xs"
          className={`shrink-0 text-slate-400 dark:text-slate-400 transition-transform duration-150 ${
            open ? 'rotate-180 text-amber-600 dark:text-amber-400' : ''
          }`}
        />
        {required && (
          <input
            type="text"
            name={name}
            required
            tabIndex={-1}
            aria-hidden="true"
            value={stringValue}
            onChange={() => {}}
            onFocus={() => triggerRef.current?.focus()}
            className="sr-only pointer-events-none"
          />
        )}
      </button>

      {open &&
        !disabled &&
        createPortal(
          <div
            ref={panelRef}
            data-searchable-select-panel="true"
            style={panelStyle}
            onMouseDown={(e) => {
              // Cegah blur/close dari modal backdrop atau klik di area non-input panel
              e.stopPropagation();
            }}
            onClick={(e) => {
              // Cegah React portal event bubbling ke parent card/row/modal
              e.stopPropagation();
            }}
            onWheel={(e) => {
              // Isolasi scroll agar tidak memicu scroll halaman/Lenis atau zoom Web-CAD
              e.stopPropagation();
            }}
            className={`z-[200] flex flex-col rounded-xl bg-white dark:bg-[#182234] border border-slate-200 dark:border-slate-700/80 shadow-[var(--shadow-luxury-popover)] overflow-hidden ${
              openUpward ? 'origin-bottom' : 'origin-top'
            } ${dropdownClassName}`}
          >
            {/* Bar Pencarian */}
            <div className="p-2 border-b border-slate-200 dark:border-slate-700/70 bg-slate-50/80 dark:bg-[#111927]">
              <div className="relative flex items-center">
                <FlaticonIcon
                  name="search"
                  size="xs"
                  className="absolute left-2.5 text-slate-400 dark:text-slate-500 pointer-events-none"
                />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setHighlightedIndex(-1);
                  }}
                  onKeyDown={handleSearchKeyDown}
                  placeholder={searchPlaceholder}
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full pl-7 pr-7 py-1.5 text-xs rounded-lg bg-white dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/80 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-amber-500 dark:focus:border-amber-400"
                />
                {query && (
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => {
                      setQuery('');
                      searchInputRef.current?.focus();
                    }}
                    title="Hapus pencarian"
                    className="absolute right-1.5 p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <FlaticonIcon name="cross-small" size="xs" />
                  </button>
                )}
              </div>
            </div>

            {/* Daftar Opsi Scrollable */}
            <div
              ref={listRef}
              role="listbox"
              style={{ maxHeight: 'var(--ss-list-max-h, 240px)' }}
              className="overflow-y-auto overscroll-contain py-1 scroll-smooth"
            >
              {groupedRenderItems.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-slate-500 dark:text-slate-400">
                  {emptyText}
                </div>
              ) : (
                groupedRenderItems.map((entry) => {
                  if (entry.kind === 'group') {
                    return (
                      <div
                        key={entry.key}
                        className="px-3 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 select-none bg-slate-50/70 dark:bg-[#111927]/60"
                      >
                        {entry.label}
                      </div>
                    );
                  }

                  const { option, flatIdx } = entry;
                  const isSelected = option.value === stringValue;
                  const isHighlighted = flatIdx === effectiveHighlightedIndex;

                  return (
                    <button
                      key={entry.key}
                      type="button"
                      role="option"
                      data-ss-idx={flatIdx}
                      aria-selected={isSelected}
                      disabled={option.disabled}
                      onMouseEnter={() => {
                        if (!option.disabled) setHighlightedIndex(flatIdx);
                      }}
                      onClick={() => selectOption(option)}
                      className={`w-full px-3 py-1.5 text-left text-xs flex items-center justify-between gap-2 transition-colors ${
                        option.disabled
                          ? 'opacity-45 cursor-not-allowed text-slate-400 dark:text-slate-500'
                          : isSelected
                          ? 'bg-amber-50 dark:bg-[#f59e0b]/15 text-amber-800 dark:text-amber-300 font-semibold cursor-pointer'
                          : isHighlighted
                          ? 'bg-slate-100 dark:bg-[#1e293b] text-slate-900 dark:text-slate-100 cursor-pointer'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1e293b] cursor-pointer'
                      }`}
                    >
                      <span className="truncate flex-1 min-w-0" title={option.label}>
                        {option.label}
                      </span>
                      {isSelected && (
                        <FlaticonIcon
                          name="check"
                          size="xs"
                          className="shrink-0 text-amber-600 dark:text-amber-400"
                        />
                      )}
                    </button>
                  );
                })
              )}

              {hiddenCount > 0 && (
                <button
                  type="button"
                  onClick={() => setShowAllLarge(true)}
                  className="w-full px-3 py-2 text-center text-[11px] font-medium text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-[#f59e0b]/10 border-t border-slate-100 dark:border-slate-700/60 cursor-pointer"
                >
                  Tampilkan {hiddenCount} opsi lainnya (atau ketik untuk menyaring)
                </button>
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
};

export default SearchableSelect;
