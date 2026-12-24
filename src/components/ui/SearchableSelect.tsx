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
import { useTabStore } from '../../stores/useTabStore';
import { FlaticonIcon } from './FlaticonIcon';

export type SearchableSelectBadgeVariant = 'success' | 'warning' | 'danger' | 'neutral';

export interface SearchableSelectBadge {
  text: string;
  variant: SearchableSelectBadgeVariant;
}

export interface SearchableSelectOption {
  value: string;
  label: string;
  subLabel?: string;
  badge?: SearchableSelectBadge;
  group?: string;
  searchKeywords?: string;
  /** Alias kompatibilitas lama untuk `searchKeywords` */
  keywords?: string;
  disabled?: boolean;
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
  allowClear?: boolean;
  recentKey?: string;
  userId?: string;
  className?: string;
  dropdownClassName?: string;
  id?: string;
  name?: string;
  title?: string;
  'aria-label'?: string;
  autoFocus?: boolean;
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
}

const INITIAL_BATCH_SIZE = 50;
const LOAD_MORE_STEP = 50;
const MAX_RECENT_ITEMS = 5;
const MOBILE_BREAKPOINT_QUERY = '(max-width: 767px)';

const BADGE_VARIANT_CLASSES: Record<SearchableSelectBadgeVariant, string> = {
  success:
    'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
  warning:
    'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
  danger:
    'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30',
  neutral:
    'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-700/40 dark:text-slate-300 dark:border-slate-600/50',
};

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

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function renderHighlightedText(text: string, tokens: string[]): React.ReactNode {
  if (!text || tokens.length === 0) return text;
  const escaped = tokens
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp);
  if (escaped.length === 0) return text;

  const regex = new RegExp(`(${escaped.join('|')})`, 'ig');
  const parts = text.split(regex);
  if (parts.length <= 1) return text;

  const lowerTokens = new Set(tokens.map((t) => t.toLowerCase()));
  return parts.map((part, idx) =>
    lowerTokens.has(part.toLowerCase()) ? (
      <mark
        key={idx}
        className="bg-amber-200/85 dark:bg-amber-500/35 text-slate-900 dark:text-amber-100 rounded-[2px] px-0.5 font-semibold"
      >
        {part}
      </mark>
    ) : (
      part
    )
  );
}

function getRecentStorageKey(userId: string, recentKey: string): string {
  return `mtccore_recent_${userId || 'guest'}_${recentKey}`;
}

function readRecentValues(userId: string, recentKey?: string): string[] {
  if (!recentKey || typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(getRecentStorageKey(userId, recentKey));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === 'string' && v.length > 0).slice(0, MAX_RECENT_ITEMS)
      : [];
  } catch {
    return [];
  }
}

function writeRecentValue(userId: string, recentKey: string, val: string): string[] {
  if (!recentKey || !val || typeof window === 'undefined') return [];
  try {
    const prev = readRecentValues(userId, recentKey);
    const next = [val, ...prev.filter((item) => item !== val)].slice(0, MAX_RECENT_ITEMS);
    window.localStorage.setItem(getRecentStorageKey(userId, recentKey), JSON.stringify(next));
    return next;
  } catch {
    return [];
  }
}

function useIsMobileViewport(): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia(MOBILE_BREAKPOINT_QUERY).matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(MOBILE_BREAKPOINT_QUERY);
    const handleChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    mq.addEventListener('change', handleChange);
    return () => mq.removeEventListener('change', handleChange);
  }, []);

  return isMobile;
}

type RenderEntry =
  | { kind: 'group'; label: string; isRecent?: boolean; key: string }
  | {
      kind: 'option';
      option: SearchableSelectOption;
      flatIdx: number;
      isRecent?: boolean;
      key: string;
    };

/**
 * Global Pro Searchable Combobox (Search + Scroll) untuk MTC Core.
 * - Mendukung `label`, `subLabel`, `badge` status, `group` sticky header, & `searchKeywords`.
 * - Multi-field real-time search (case-insensitive substring & multi-kata) + highlight amber.
 * - Tombol Clear (`×`) sekali klik pada trigger box tanpa membuka dropdown.
 * - Recent Items (`recentKey`) tersimpan di localStorage per user, dipin di grup "TERAKHIR DIPAKAI".
 * - Mobile Bottom Sheet otomatis (< 768px) + Desktop Floating Portal auto-flip.
 * - Progressive batch rendering (50 item awal, load +50 otomatis saat scroll) agar 0ms lag.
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
  allowClear,
  recentKey,
  userId: userIdProp,
  className = '',
  dropdownClassName = '',
  id,
  name,
  title,
  'aria-label': ariaLabel,
  autoFocus = false,
  onClick,
}) => {
  const storeUserId = useTabStore((s) => s.currentUser?.id || 'guest');
  const effectiveUserId = userIdProp || storeUserId;
  const isMobile = useIsMobileViewport();

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const openScrollTargetRef = useRef<number>(-1);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [renderLimit, setRenderLimit] = useState(INITIAL_BATCH_SIZE);
  const [panelStyle, setPanelStyle] = useState<React.CSSProperties>({});
  const [openUpward, setOpenUpward] = useState(false);
  const [recentValues, setRecentValues] = useState<string[]>([]);

  const stringValue = value !== undefined && value !== null ? String(value) : '';

  const resolvedOptions = useMemo<SearchableSelectOption[]>(() => {
    if (options) return options;
    if (children) return parseOptionsFromChildren(children);
    return [];
  }, [options, children]);

  const hasRichMeta = useMemo(
    () => resolvedOptions.some((o) => Boolean(o.subLabel || o.badge)),
    [resolvedOptions]
  );

  const selectedOption = useMemo(
    () => resolvedOptions.find((opt) => opt.value === stringValue) ?? null,
    [resolvedOptions, stringValue]
  );

  const queryTokens = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    return trimmed ? trimmed.split(/\s+/).filter(Boolean) : [];
  }, [query]);

  const filteredOptions = useMemo(() => {
    if (queryTokens.length === 0) return resolvedOptions;
    return resolvedOptions.filter((opt) => {
      const haystack = `${opt.label} ${opt.subLabel ?? ''} ${opt.group ?? ''} ${
        opt.searchKeywords ?? ''
      } ${opt.keywords ?? ''} ${opt.value}`.toLowerCase();
      return queryTokens.every((tok) => haystack.includes(tok));
    });
  }, [resolvedOptions, queryTokens]);

  // Recent options (hanya item yang cocok filter saat mencari)
  const recentOptions = useMemo<SearchableSelectOption[]>(() => {
    if (!recentKey || recentValues.length === 0) return [];
    const lookup = new Map<string, SearchableSelectOption>();
    for (const opt of filteredOptions) {
      if (opt.value && !lookup.has(opt.value)) {
        lookup.set(opt.value, opt);
      }
    }
    const matched: SearchableSelectOption[] = [];
    for (const val of recentValues) {
      const found = lookup.get(val);
      if (found) matched.push(found);
    }
    return matched;
  }, [recentKey, recentValues, filteredOptions]);

  const visibleMainOptions = useMemo(() => {
    if (filteredOptions.length <= renderLimit) return filteredOptions;
    return filteredOptions.slice(0, renderLimit);
  }, [filteredOptions, renderLimit]);

  const hiddenCount = filteredOptions.length - visibleMainOptions.length;

  // Bangun daftar linear untuk navigasi keyboard + struktur rendering sticky group
  const { renderEntries, flatOptions } = useMemo(() => {
    const entries: RenderEntry[] = [];
    const flat: SearchableSelectOption[] = [];

    if (recentOptions.length > 0) {
      entries.push({
        kind: 'group',
        label: 'TERAKHIR DIPAKAI',
        isRecent: true,
        key: 'grp-recent-pinned',
      });
      recentOptions.forEach((opt, i) => {
        entries.push({
          kind: 'option',
          option: opt,
          flatIdx: flat.length,
          isRecent: true,
          key: `recent-${i}-${opt.value}`,
        });
        flat.push(opt);
      });
    }

    let lastGroup: string | undefined = undefined;
    visibleMainOptions.forEach((opt, i) => {
      if (opt.group && opt.group !== lastGroup) {
        entries.push({
          kind: 'group',
          label: opt.group,
          key: `grp-${i}-${opt.group}`,
        });
        lastGroup = opt.group;
      } else if (!opt.group && lastGroup !== undefined) {
        lastGroup = undefined;
      }
      entries.push({
        kind: 'option',
        option: opt,
        flatIdx: flat.length,
        key: `opt-${i}-${opt.value}`,
      });
      flat.push(opt);
    });

    return { renderEntries: entries, flatOptions: flat };
  }, [recentOptions, visibleMainOptions]);

  const updatePosition = useCallback(() => {
    if (isMobile) return;
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const viewportH = window.innerHeight;
    const viewportW = window.innerWidth;
    const margin = 8;

    const spaceBelow = viewportH - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const shouldFlip = spaceBelow < 250 && spaceAbove > spaceBelow;
    const availableSpace = Math.max(160, shouldFlip ? spaceAbove : spaceBelow);
    const maxListHeight = Math.min(280, Math.max(110, availableSpace - 56));

    const preferredMinW = hasRichMeta ? 280 : 190;
    const minMenuWidth = Math.min(Math.max(rect.width, preferredMinW), viewportW - margin * 2);
    const maxMenuWidth = Math.min(Math.max(rect.width, hasRichMeta ? 460 : 380), viewportW - margin * 2);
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
      width: rect.width >= preferredMinW ? rect.width : undefined,
      ...(shouldFlip
        ? { bottom: Math.max(margin, viewportH - rect.top + 4) }
        : { top: Math.max(margin, rect.bottom + 4) }),
      ['--ss-list-max-h' as string]: `${maxListHeight}px`,
    });
  }, [isMobile, hasRichMeta]);

  const closeMenu = useCallback((returnFocus = false) => {
    setOpen(false);
    setQuery('');
    setRenderLimit(INITIAL_BATCH_SIZE);
    setHighlightedIndex(-1);
    if (returnFocus) {
      requestAnimationFrame(() => triggerRef.current?.focus());
    }
  }, []);

  const openMenu = useCallback(
    (initialChar = '') => {
      if (disabled) return;
      const loadedRecent = recentKey ? readRecentValues(effectiveUserId, recentKey) : [];
      setRecentValues(loadedRecent);
      setQuery(initialChar);
      setRenderLimit(INITIAL_BATCH_SIZE);

      if (!initialChar) {
        const selectedIdx = resolvedOptions.findIndex(
          (o) => !o.disabled && o.value === stringValue
        );
        const offset = loadedRecent.length > 0 ? loadedRecent.filter((rv) => resolvedOptions.some((o) => o.value === rv)).length : 0;
        if (selectedIdx >= 0 && selectedIdx < INITIAL_BATCH_SIZE) {
          setHighlightedIndex(selectedIdx + offset);
          openScrollTargetRef.current = selectedIdx + offset;
        } else {
          setHighlightedIndex(0);
          openScrollTargetRef.current = -1;
        }
      } else {
        setHighlightedIndex(-1);
        openScrollTargetRef.current = -1;
      }
      setOpen(true);
    },
    [disabled, recentKey, effectiveUserId, resolvedOptions, stringValue]
  );

  // Hitung posisi desktop saat terbuka + saat scroll/resize
  useLayoutEffect(() => {
    if (!open || isMobile) return;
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
  }, [open, isMobile, updatePosition]);

  // Auto-focus search input & scroll ke opsi terpilih saat dibuka
  useEffect(() => {
    if (!open) return;
    const targetIdx = openScrollTargetRef.current;
    const raf = requestAnimationFrame(() => {
      // Pada mobile, fokus hanya jika bukan dari click luar agar transisi sheet halus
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
      highlightedIndex < flatOptions.length &&
      !flatOptions[highlightedIndex]?.disabled
    ) {
      return highlightedIndex;
    }
    return flatOptions.findIndex((o) => !o.disabled);
  }, [highlightedIndex, flatOptions]);

  // Outside click (desktop)
  useEffect(() => {
    if (!open || isMobile) return;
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
  }, [open, isMobile, closeMenu]);

  const selectOption = useCallback(
    (opt: SearchableSelectOption) => {
      if (opt.disabled) return;
      if (recentKey && opt.value) {
        const updated = writeRecentValue(effectiveUserId, recentKey, opt.value);
        setRecentValues(updated);
      }
      if (opt.value !== stringValue) {
        onChange(opt.value);
      }
      closeMenu(!isMobile);
    },
    [onChange, stringValue, closeMenu, recentKey, effectiveUserId, isMobile]
  );

  const handleClear = useCallback(
    (e: React.MouseEvent<HTMLSpanElement> | React.KeyboardEvent<HTMLSpanElement>) => {
      e.preventDefault();
      e.stopPropagation();
      if (disabled) return;
      onChange('');
      if (open) closeMenu(false);
    },
    [disabled, onChange, open, closeMenu]
  );

  const handleListScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      if (hiddenCount <= 0) return;
      const el = e.currentTarget;
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 80) {
        setRenderLimit((prev) => prev + LOAD_MORE_STEP);
      }
    },
    [hiddenCount]
  );

  const moveHighlight = useCallback(
    (dir: 1 | -1) => {
      const len = flatOptions.length;
      if (len === 0) return;
      let idx = effectiveHighlightedIndex;
      for (let step = 0; step < len; step++) {
        idx = idx < 0 ? (dir === 1 ? 0 : len - 1) : (idx + dir + len) % len;
        if (!flatOptions[idx].disabled) {
          setHighlightedIndex(idx);
          const el = listRef.current?.querySelector<HTMLElement>(
            `[data-ss-idx="${idx}"]`
          );
          el?.scrollIntoView({ block: 'nearest' });
          return;
        }
      }
    },
    [flatOptions, effectiveHighlightedIndex]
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
      if (effectiveHighlightedIndex >= 0 && flatOptions[effectiveHighlightedIndex]) {
        selectOption(flatOptions[effectiveHighlightedIndex]);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeMenu(true);
    } else if (e.key === 'Tab' && !isMobile) {
      closeMenu(false);
    }
  };

  const displayLabel = selectedOption?.label ?? placeholder;
  const isPlaceholder = !selectedOption || (selectedOption.value === '' && !stringValue);

  const shouldShowClearButton = useMemo(() => {
    if (disabled || stringValue === '') return false;
    if (allowClear === false) return false;
    if (allowClear === true) return true;
    return !required;
  }, [disabled, stringValue, allowClear, required]);

  const defaultBaseClasses =
    'luxury-input rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-slate-100';

  const sanitizedClassName = className ? className.replace(/\bblock\b/g, '').trim() : '';
  const triggerClasses = sanitizedClassName
    ? `${sanitizedClassName} inline-flex items-center justify-between gap-1.5 text-left select-none`
    : `${defaultBaseClasses} w-full inline-flex items-center justify-between gap-1.5 text-left select-none`;

  const renderPanelContent = () => (
    <>
      {isMobile && (
        <div className="shrink-0 pt-2 pb-1 px-4 flex flex-col items-center gap-1.5 border-b border-slate-100 dark:border-slate-700/60 bg-white dark:bg-[#152033]">
          <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-600" />
          <div className="w-full flex items-center justify-between gap-2 pb-1">
            <span className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
              {title || ariaLabel || placeholder || 'Pilih Opsi'}
            </span>
            <button
              type="button"
              onClick={() => closeMenu(false)}
              aria-label="Tutup"
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <FlaticonIcon name="cross-small" size="sm" />
            </button>
          </div>
        </div>
      )}

      {/* Bar Pencarian Fixed */}
      <div
        className={`shrink-0 border-b border-slate-200 dark:border-slate-700/70 bg-slate-50/90 dark:bg-[#111927] ${
          isMobile ? 'p-3' : 'p-2'
        }`}
      >
        <div className="relative flex items-center">
          <FlaticonIcon
            name="search"
            size="xs"
            className="absolute left-2.5 text-slate-400 dark:text-slate-500 pointer-events-none"
          />
          <input
            ref={searchInputRef}
            type="text"
            inputMode="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setRenderLimit(INITIAL_BATCH_SIZE);
              setHighlightedIndex(-1);
              if (listRef.current) listRef.current.scrollTop = 0;
            }}
            onKeyDown={handleSearchKeyDown}
            placeholder={searchPlaceholder}
            autoComplete="off"
            spellCheck={false}
            className={`w-full pl-8 pr-8 rounded-lg bg-white dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/80 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-amber-500 dark:focus:border-amber-400 ${
              isMobile ? 'py-2.5 text-sm' : 'py-1.5 text-xs'
            }`}
          />
          {query && (
            <button
              type="button"
              tabIndex={-1}
              onClick={() => {
                setQuery('');
                setRenderLimit(INITIAL_BATCH_SIZE);
                searchInputRef.current?.focus();
              }}
              title="Hapus pencarian"
              className="absolute right-1.5 p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            >
              <FlaticonIcon name="cross-small" size="xs" />
            </button>
          )}
        </div>
      </div>

      {/* Daftar Opsi Scrollable dengan Sticky Group Header & Progressive Render */}
      <div
        ref={listRef}
        role="listbox"
        onScroll={handleListScroll}
        style={
          isMobile
            ? { maxHeight: 'calc(80dvh - 118px)' }
            : { maxHeight: 'var(--ss-list-max-h, 280px)' }
        }
        className="overflow-y-auto overscroll-contain flex-1 min-h-0 scroll-smooth"
      >
        {renderEntries.length === 0 ? (
          <div className="px-3 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
            {emptyText}
          </div>
        ) : (
          renderEntries.map((entry) => {
            if (entry.kind === 'group') {
              return (
                <div
                  key={entry.key}
                  className={`sticky top-0 z-10 px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider select-none backdrop-blur-sm border-y flex items-center gap-1.5 ${
                    entry.isRecent
                      ? 'bg-amber-50/95 dark:bg-amber-950/75 text-amber-800 dark:text-amber-300 border-amber-200/80 dark:border-amber-500/25'
                      : 'bg-slate-100/95 dark:bg-[#111927]/95 text-slate-500 dark:text-slate-400 border-slate-200/70 dark:border-slate-700/60'
                  }`}
                >
                  {entry.isRecent && (
                    <FlaticonIcon
                      name="clock"
                      size="xs"
                      className="text-amber-600 dark:text-amber-400"
                    />
                  )}
                  <span className="truncate">{entry.label}</span>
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
                  if (!option.disabled && !isMobile) setHighlightedIndex(flatIdx);
                }}
                onClick={() => selectOption(option)}
                className={`w-full text-left flex items-center justify-between gap-2.5 transition-colors border-b border-slate-100/70 dark:border-slate-800/40 last:border-b-0 ${
                  isMobile ? 'px-4 py-3 min-h-[46px]' : 'px-3 py-2'
                } ${
                  option.disabled
                    ? 'opacity-45 cursor-not-allowed text-slate-400 dark:text-slate-500'
                    : isSelected
                    ? 'bg-amber-50 dark:bg-[#f59e0b]/15 text-amber-900 dark:text-amber-200 cursor-pointer'
                    : isHighlighted
                    ? 'bg-slate-100 dark:bg-[#1e293b] text-slate-900 dark:text-slate-100 cursor-pointer'
                    : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1e293b] cursor-pointer'
                }`}
              >
                <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                  <span
                    className={`truncate leading-snug ${isMobile ? 'text-sm' : 'text-xs'} ${
                      isSelected ? 'font-semibold' : 'font-medium'
                    }`}
                    title={option.label}
                  >
                    {renderHighlightedText(option.label, queryTokens)}
                  </span>
                  {option.subLabel && (
                    <span
                      className={`truncate leading-tight text-slate-500 dark:text-slate-400 ${
                        isMobile ? 'text-[11px]' : 'text-[10px]'
                      }`}
                      title={option.subLabel}
                    >
                      {renderHighlightedText(option.subLabel, queryTokens)}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {option.badge && (
                    <span
                      className={`px-1.5 py-0.5 rounded-full border font-semibold whitespace-nowrap leading-none ${
                        isMobile ? 'text-[10px]' : 'text-[10px]'
                      } ${BADGE_VARIANT_CLASSES[option.badge.variant]}`}
                    >
                      {option.badge.text}
                    </span>
                  )}
                  {isSelected && (
                    <FlaticonIcon
                      name="check"
                      size="xs"
                      className="shrink-0 text-amber-600 dark:text-amber-400"
                    />
                  )}
                </div>
              </button>
            );
          })
        )}

        {hiddenCount > 0 && (
          <button
            type="button"
            onClick={() => setRenderLimit((prev) => prev + LOAD_MORE_STEP)}
            className="w-full px-3 py-2.5 text-center text-[11px] font-medium text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-[#f59e0b]/10 border-t border-slate-100 dark:border-slate-700/60 cursor-pointer"
          >
            Menampilkan {visibleMainOptions.length} dari {filteredOptions.length} — scroll atau klik
            untuk muat {Math.min(LOAD_MORE_STEP, hiddenCount)} lagi
          </button>
        )}
      </div>
    </>
  );

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        autoFocus={autoFocus}
        title={title || (selectedOption?.subLabel ? `${displayLabel} — ${selectedOption.subLabel}` : displayLabel)}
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

        <span className="inline-flex items-center gap-0.5 shrink-0">
          {shouldShowClearButton && (
            <span
              role="button"
              tabIndex={0}
              aria-label="Hapus pilihan"
              title="Hapus pilihan"
              onClick={handleClear}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') handleClear(e);
              }}
              className="p-0.5 -mr-0.5 rounded text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 transition-colors cursor-pointer"
            >
              <FlaticonIcon name="cross-small" size="xs" />
            </span>
          )}
          <FlaticonIcon
            name="angle-small-down"
            size="xs"
            className={`shrink-0 text-slate-400 dark:text-slate-400 transition-transform duration-150 ${
              open ? 'rotate-180 text-amber-600 dark:text-amber-400' : ''
            }`}
          />
        </span>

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
          isMobile ? (
            <div
              data-searchable-select-panel="true"
              className="fixed inset-0 z-[1100] flex flex-col justify-end"
              onMouseDown={(e) => {
                e.stopPropagation();
                if (e.target === e.currentTarget) closeMenu(false);
              }}
              onClick={(e) => {
                e.stopPropagation();
                if (e.target === e.currentTarget) closeMenu(false);
              }}
              onWheel={(e) => e.stopPropagation()}
            >
              <div
                className="absolute inset-0 bg-slate-950/60 backdrop-blur-[2px]"
                onClick={() => closeMenu(false)}
              />
              <div
                ref={panelRef}
                role="dialog"
                aria-modal="true"
                className={`relative z-[1101] w-full max-h-[82dvh] flex flex-col rounded-t-2xl bg-white dark:bg-[#152033] border-t border-slate-200 dark:border-slate-700/80 shadow-2xl overflow-hidden pb-[env(safe-area-inset-bottom)] ${dropdownClassName}`}
              >
                {renderPanelContent()}
              </div>
            </div>
          ) : (
            <div
              ref={panelRef}
              data-searchable-select-panel="true"
              style={panelStyle}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              onWheel={(e) => e.stopPropagation()}
              className={`z-[1100] flex flex-col rounded-xl bg-white dark:bg-[#182234] border border-slate-200 dark:border-slate-700/80 shadow-[var(--shadow-luxury-popover)] overflow-hidden ${
                openUpward ? 'origin-bottom' : 'origin-top'
              } ${dropdownClassName}`}
            >
              {renderPanelContent()}
            </div>
          ),
          document.body
        )}
    </>
  );
};

export default SearchableSelect;
