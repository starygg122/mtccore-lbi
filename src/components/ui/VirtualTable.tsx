import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { SkeletonTableRows } from './Skeleton';
import { EmptyState } from './EmptyState';
import { FlaticonIcon, type FlaticonName } from './FlaticonIcon';
import { TableDensityToggle } from './TableDensityToggle';
import { useInitialLoadGuard } from '../../hooks/useDelayedSkeleton';
import {
  getDensityCellClasses,
  getDensityHeaderClasses,
  useEffectiveTableDensity,
  type TableDensity,
} from '../../stores/useTableDensityStore';
import { naturalCompare } from '../../utils/pmNaturalSort';

export interface VirtualColumn<T> {
  key: string;
  header: string;
  width?: string;
  align?: 'left' | 'center' | 'right';
  sortable?: boolean;
  filterable?: boolean;
  sortValue?: (row: T) => string | number | null | undefined;
  filterValue?: (row: T) => string;
  render: (row: T, index: number) => React.ReactNode;
}

interface VirtualTableProps<T> {
  data: T[];
  columns: VirtualColumn<T>[];
  getRowKey: (row: T, index: number) => string | number;
  estimateRowHeight?: number;
  maxHeightClass?: string;
  isLoading?: boolean;
  skeletonRows?: number;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyIcon?: FlaticonName;
  onRowClick?: (row: T) => void;
  className?: string;
  defaultViewMode?: 'page' | 'scroll';
  defaultPageSize?: number;
  showTableControls?: boolean;
  showDensityToggle?: boolean;
  emptyActionLabel?: string;
  onEmptyAction?: () => void;
}

const NON_DATA_COLUMN_KEYS = new Set([
  'actions',
  'action',
  'aksi',
  'act',
  'select',
  'aksi_pdf',
  'dl',
  'diff',
]);

function extractAutoValue<T>(row: T, key: string): unknown {
  if (row && typeof row === 'object') {
    const rec = row as Record<string, unknown>;
    if (key in rec) return rec[key];
  }
  return undefined;
}

function extractReactText(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) {
    return node.map(extractReactText).filter(Boolean).join(' ');
  }
  if (React.isValidElement(node)) {
    const props = node.props as {
      children?: React.ReactNode;
      label?: unknown;
      title?: unknown;
    };
    const parts: string[] = [];
    if (props.children !== undefined) {
      const cText = extractReactText(props.children);
      if (cText) parts.push(cText);
    }
    if (
      parts.length === 0 &&
      (typeof props.label === 'string' || typeof props.label === 'number')
    ) {
      parts.push(String(props.label));
    }
    if (parts.length === 0 && typeof props.title === 'string') {
      parts.push(props.title);
    }
    return parts.join(' ').trim();
  }
  return '';
}

function defaultFilterText<T>(row: T, col: VirtualColumn<T>, idx = 0): string {
  if (col.filterValue) return String(col.filterValue(row) ?? '');
  const raw = extractAutoValue(row, col.key);
  if (raw !== null && raw !== undefined && typeof raw !== 'object') {
    return String(raw);
  }
  const renderedText = extractReactText(col.render(row, idx));
  if (renderedText) return renderedText;
  if (raw && typeof raw === 'object') return JSON.stringify(raw);
  return '';
}

function defaultSortVal<T>(row: T, col: VirtualColumn<T>, idx = 0): string | number {
  let raw = col.sortValue ? col.sortValue(row) : extractAutoValue(row, col.key);
  if (
    !col.sortValue &&
    (raw === undefined || raw === null || (typeof raw === 'object' && raw !== null))
  ) {
    const renderedText = extractReactText(col.render(row, idx));
    if (renderedText) return renderedText.toLowerCase();
  }
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'number') return raw;
  if (typeof raw === 'boolean') return raw ? 1 : 0;
  return String(raw).toLowerCase();
}

interface TableRowItemProps<T> {
  row: T;
  rowIndex: number;
  visibleColumns: VirtualColumn<T>[];
  density: TableDensity;
  onRowClick?: (row: T) => void;
  measureRef?: (node: HTMLTableRowElement | null) => void;
  dataIndex?: number;
}

function TableRowInner<T>({
  row,
  rowIndex,
  visibleColumns,
  density,
  onRowClick,
  measureRef,
  dataIndex,
}: TableRowItemProps<T>) {
  const cellPad = getDensityCellClasses(density);
  return (
    <tr
      data-index={dataIndex}
      ref={measureRef}
      onClick={onRowClick ? () => onRowClick(row) : undefined}
      className={`transition-colors duration-100 ${
        onRowClick
          ? 'hover:bg-amber-50/60 dark:hover:bg-[#1e293b] cursor-pointer'
          : 'hover:bg-slate-50 dark:hover:bg-white/[0.03]'
      }`}
    >
      {visibleColumns.map((col) => (
        <td
          key={col.key}
          className={`${cellPad} ${NON_DATA_COLUMN_KEYS.has(col.key) ? 'print:hidden' : ''} ${
            col.align === 'right'
              ? 'text-right'
              : col.align === 'center'
                ? 'text-center'
                : 'text-left'
          }`}
        >
          {col.render(row, rowIndex)}
        </td>
      ))}
    </tr>
  );
}

const MemoTableRow = React.memo(TableRowInner) as typeof TableRowInner;

/**
 * Tabel enterprise universal (Dual-Theme, Memoized, Virtualized Scroll & Pagination).
 */
function VirtualTableInner<T>({
  data,
  columns,
  getRowKey,
  estimateRowHeight = 40,
  maxHeightClass = 'max-h-[540px]',
  isLoading = false,
  skeletonRows = 6,
  emptyTitle = 'Tidak ada data',
  emptyDescription,
  emptyIcon = 'list',
  onRowClick,
  className = '',
  defaultViewMode = 'page',
  defaultPageSize = 15,
  showTableControls = true,
  showDensityToggle = true,
  emptyActionLabel,
  onEmptyAction,
}: VirtualTableProps<T>) {
  const { density, isCompact } = useEffectiveTableDensity();
  const headerPad = getDensityHeaderClasses(density);
  const parentRef = useRef<HTMLDivElement | null>(null);
  const colMenuRef = useRef<HTMLDivElement | null>(null);

  const [viewMode, setViewMode] = useState<'page' | 'scroll'>(defaultViewMode);
  const [pageSize, setPageSize] = useState<number>(defaultPageSize);
  const [pageSizeInput, setPageSizeInput] = useState<string>(String(defaultPageSize));
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [hiddenCols, setHiddenCols] = useState<Record<string, boolean>>({});
  const [colMenuOpen, setColMenuOpen] = useState(false);

  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [colFilters, setColFilters] = useState<Record<string, string>>({});
  const [openFilterKey, setOpenFilterKey] = useState<string | null>(null);
  const [isPrinting, setIsPrinting] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onBefore = () => setIsPrinting(true);
    const onAfter = () => setIsPrinting(false);
    window.addEventListener('beforeprint', onBefore);
    window.addEventListener('afterprint', onAfter);
    return () => {
      window.removeEventListener('beforeprint', onBefore);
      window.removeEventListener('afterprint', onAfter);
    };
  }, []);

  useEffect(() => {
    if (!colMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (colMenuRef.current && !colMenuRef.current.contains(e.target as Node)) {
        setColMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setColMenuOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [colMenuOpen]);

  const visibleColumns = useMemo(
    () => columns.filter((c) => !hiddenCols[c.key]),
    [columns, hiddenCols]
  );

  const activeColFilterEntries = useMemo(
    () => Object.entries(colFilters).filter(([, v]) => v.trim() !== ''),
    [colFilters]
  );

  const processedData = useMemo(() => {
    let rows = data;
    if (activeColFilterEntries.length > 0) {
      rows = rows.filter((row, idx) =>
        activeColFilterEntries.every(([key, q]) => {
          const col = columns.find((c) => c.key === key);
          if (!col) return true;
          return defaultFilterText(row, col, idx).toLowerCase().includes(q.trim().toLowerCase());
        })
      );
    }

    if (sortKey) {
      const col = columns.find((c) => c.key === sortKey);
      if (col) {
        rows = [...rows].sort((a, b) => {
          const va = defaultSortVal(a, col);
          const vb = defaultSortVal(b, col);
          const cmp = naturalCompare(va, vb);
          return sortDir === 'asc' ? cmp : -cmp;
        });
      }
    }

    return rows;
  }, [data, columns, activeColFilterEntries, sortKey, sortDir]);

  const safePageSize = Math.max(1, pageSize);
  const totalPages = Math.max(1, Math.ceil(processedData.length / safePageSize));
  const clampedPage = Math.min(currentPage, totalPages);

  const displayData = useMemo(() => {
    if (isPrinting || viewMode === 'scroll') return processedData;
    const start = (clampedPage - 1) * safePageSize;
    return processedData.slice(start, start + safePageSize);
  }, [processedData, isPrinting, viewMode, clampedPage, safePageSize]);

  const effectiveEstimateRowHeight = isCompact ? Math.min(32, estimateRowHeight) : estimateRowHeight;

  const rowVirtualizer = useVirtualizer({
    count: displayData.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => effectiveEstimateRowHeight,
    overscan: 8,
  });

  const handleApplyPageSize = useCallback((raw: string) => {
    setPageSizeInput(raw);
    const n = parseInt(raw, 10);
    if (Number.isFinite(n) && n >= 1 && n <= 5000) {
      setPageSize(n);
      setCurrentPage(1);
    }
  }, []);

  const handleToggleSort = useCallback(
    (col: VirtualColumn<T>, explicitDir?: 'asc' | 'desc') => {
      const canSortCol =
        col.sortable ??
        (!NON_DATA_COLUMN_KEYS.has(col.key) && col.header.trim() !== '');
      if (!canSortCol) return;
      if (explicitDir) {
        setSortKey(col.key);
        setSortDir(explicitDir);
      } else if (sortKey === col.key) {
        if (sortDir === 'asc') {
          setSortDir('desc');
        } else {
          setSortKey(null);
        }
      } else {
        setSortKey(col.key);
        setSortDir('asc');
      }
      setCurrentPage(1);
    },
    [sortKey, sortDir]
  );

  const toggleColumnVisibility = useCallback(
    (key: string) => {
      setHiddenCols((prev) => {
        const nextHidden = !prev[key];
        const nextCount = columns.filter(
          (c) => !(c.key === key ? nextHidden : prev[c.key])
        ).length;
        if (nextCount < 1) return prev;
        return { ...prev, [key]: nextHidden };
      });
    },
    [columns]
  );

  const { showSkeleton, isPendingInitial } = useInitialLoadGuard(isLoading, data.length > 0, 150);

  // Aturan Skeleton Wajib:
  // 1) Jika data sudah ada di cache (`data.length > 0`), langsung tampilkan data (0ms, tanpa kedip).
  // 2) Jika initial load selesai < 150ms, jangan tampilkan skeleton (tahan EmptyState agar tidak flash).
  // 3) Jika initial load > 150ms dan data masih kosong, tampilkan skeleton tabel sesuai kolom asli.
  if (isPendingInitial) {
    if (!showSkeleton) {
      return (
        <div
          aria-busy="true"
          className={`bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 min-h-[260px] shadow-[var(--shadow-luxury-card)] ${className}`}
        />
      );
    }
    return (
      <div
        role="status"
        aria-label="Memuat data tabel"
        className={`bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 overflow-x-auto shadow-[var(--shadow-luxury-card)] ${className}`}
      >
        <table className="w-full text-left border-collapse text-xs tabular-nums">
          <thead>
            <tr className="bg-slate-50 dark:bg-[#1e293b] border-b border-slate-200 dark:border-slate-700/60 text-[#475569] dark:text-slate-400">
              {visibleColumns.map((col) => (
                <th
                  key={col.key}
                  style={col.width ? { width: col.width } : undefined}
                  className={`py-2.5 px-3 font-semibold ${
                    col.align === 'right'
                      ? 'text-right'
                      : col.align === 'center'
                        ? 'text-center'
                        : 'text-left'
                  }`}
                >
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
            <SkeletonTableRows rows={skeletonRows} columns={visibleColumns.length} compact={isCompact} />
          </tbody>
        </table>
      </div>
    );
  }

  if (data.length === 0) {
    return (
      <EmptyState
        icon={emptyIcon}
        title={emptyTitle}
        description={emptyDescription}
        actionLabel={emptyActionLabel}
        onAction={onEmptyAction}
        className={className}
      />
    );
  }

  const virtualRows = rowVirtualizer.getVirtualItems();
  const paddingTop = viewMode === 'scroll' && virtualRows.length > 0 ? virtualRows[0].start : 0;
  const paddingBottom =
    viewMode === 'scroll' && virtualRows.length > 0
      ? rowVirtualizer.getTotalSize() - virtualRows[virtualRows.length - 1].end
      : 0;

  const pageStartIdx = (clampedPage - 1) * safePageSize;

  return (
    <div
      className={`bg-white dark:bg-[#152033] rounded-xl border border-slate-200 dark:border-slate-700/60 shadow-[var(--shadow-luxury-card)] overflow-hidden ${className}`}
    >
      {showTableControls && (
        <div className="print:hidden no-print flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-50 dark:bg-[#182336] border-b border-slate-200 dark:border-slate-700/60 text-[11px]">
          <div className="flex flex-wrap items-center gap-2">
            {/* Dual Mode Toggle */}
            <div className="inline-flex items-center rounded-lg bg-slate-200/70 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('page')}
                className={`px-2 py-0.5 rounded-md font-medium transition-colors cursor-pointer ${
                  viewMode === 'page'
                    ? 'bg-[#f59e0b] text-[#0f172a] font-semibold'
                    : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                }`}
              >
                Halaman
              </button>
              <button
                type="button"
                onClick={() => setViewMode('scroll')}
                className={`px-2 py-0.5 rounded-md font-medium transition-colors cursor-pointer ${
                  viewMode === 'scroll'
                    ? 'bg-[#f59e0b] text-[#0f172a] font-semibold'
                    : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-[#f8fafc]'
                }`}
              >
                Gulir
              </button>
            </div>

            {viewMode === 'page' && (
              <div className="inline-flex items-center gap-1.5 text-[#475569] dark:text-slate-400">
                <span>Baris:</span>
                <input
                  type="number"
                  min={1}
                  max={5000}
                  value={pageSizeInput}
                  onChange={(e) => handleApplyPageSize(e.target.value)}
                  onBlur={() => setPageSizeInput(String(safePageSize))}
                  aria-label="Baris per halaman"
                  className="w-14 px-2 py-0.5 rounded-md bg-white dark:bg-[#0b1220] border border-slate-300 dark:border-slate-700 text-[#0f172a] dark:text-[#f8fafc] font-semibold text-center tabular-nums focus:outline-none focus:border-amber-500"
                />
                <div className="hidden sm:inline-flex items-center gap-1">
                  {[15, 25, 50, 100].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => handleApplyPageSize(String(preset))}
                      className={`px-1.5 py-0.5 rounded text-[10px] font-medium cursor-pointer border ${
                        safePageSize === preset
                          ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-400/60 text-amber-800 dark:text-amber-300'
                          : 'bg-white dark:bg-[#0b1220] border-slate-200 dark:border-slate-700/60 text-slate-500 dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-slate-200'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {sortKey && (
              <button
                type="button"
                onClick={() => {
                  setSortKey(null);
                  setCurrentPage(1);
                }}
                className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#0b1220] border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-medium cursor-pointer"
              >
                Reset Urutan
              </button>
            )}

            {activeColFilterEntries.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setColFilters({});
                  setOpenFilterKey(null);
                  setCurrentPage(1);
                }}
                className="px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-500/15 border border-amber-300 dark:border-amber-500/35 text-amber-800 dark:text-amber-300 font-medium cursor-pointer"
              >
                Reset Filter ({activeColFilterEntries.length})
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[#475569] dark:text-slate-400 tabular-nums">
              {processedData.length.toLocaleString('id-ID')} baris
              {processedData.length !== data.length
                ? ` / ${data.length.toLocaleString('id-ID')}`
                : ''}
            </span>

            {showDensityToggle && <TableDensityToggle />}

            {/* Pilih Kolom */}
            <div ref={colMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setColMenuOpen((p) => !p)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700 hover:border-amber-400/60 text-slate-700 dark:text-slate-300 font-medium cursor-pointer"
              >
                <FlaticonIcon name="list" size="xs" />
                <span className="tabular-nums">
                  Kolom {visibleColumns.length}/{columns.length}
                </span>
              </button>

              {colMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-52 max-h-64 overflow-y-auto rounded-xl bg-white dark:bg-[#182234] border border-slate-200 dark:border-slate-700 shadow-[var(--shadow-luxury-popover)] p-2 z-30 space-y-0.5">
                  <div className="flex items-center justify-between px-1.5 pb-1 mb-1 border-b border-slate-200 dark:border-slate-700/70">
                    <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                      Tampilkan Kolom
                    </span>
                    <button
                      type="button"
                      onClick={() => setHiddenCols({})}
                      className="text-[10px] text-slate-500 dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white cursor-pointer"
                    >
                      Semua
                    </button>
                  </div>
                  {columns.map((c) => {
                    const checked = !hiddenCols[c.key];
                    return (
                      <label
                        key={c.key}
                        className="flex items-center gap-2 px-1.5 py-1 rounded-md hover:bg-slate-100 dark:hover:bg-white/[0.05] text-xs text-slate-700 dark:text-slate-200 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleColumnVisibility(c.key)}
                          className="accent-amber-600 dark:accent-[#f59e0b]"
                        />
                        <span className="truncate">{c.header || c.key}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <div
        ref={parentRef}
        className={`overflow-auto overscroll-contain ${
          viewMode === 'scroll' ? maxHeightClass : 'max-h-[680px]'
        } lenis-scroller`}
      >
        <table className="w-full text-left border-collapse text-xs tabular-nums">
          <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-[#1e293b] border-b border-slate-200 dark:border-slate-700/70">
            <tr className="text-[#475569] dark:text-slate-300">
              {visibleColumns.map((col) => {
                const isInteractive =
                  !NON_DATA_COLUMN_KEYS.has(col.key) && col.header.trim() !== '';
                const canSort = col.sortable ?? isInteractive;
                const canFilter = col.filterable ?? isInteractive;
                const isSorted = sortKey === col.key;
                const hasFilter = Boolean((colFilters[col.key] || '').trim());

                return (
                  <th
                    key={col.key}
                    style={col.width ? { width: col.width } : undefined}
                    className={`${headerPad} font-semibold whitespace-nowrap align-top ${
                      NON_DATA_COLUMN_KEYS.has(col.key) ? 'print:hidden' : ''
                    } ${
                      col.align === 'right'
                        ? 'text-right'
                        : col.align === 'center'
                          ? 'text-center'
                          : 'text-left'
                    }`}
                  >
                    <div
                      className={`inline-flex items-center gap-1 ${
                        col.align === 'right'
                          ? 'justify-end w-full'
                          : col.align === 'center'
                            ? 'justify-center w-full'
                            : ''
                      }`}
                    >
                      {canSort ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleToggleSort(col)}
                            className={`inline-flex items-center gap-1 hover:text-[#0f172a] dark:hover:text-[#f8fafc] cursor-pointer ${
                              isSorted ? 'text-amber-700 dark:text-amber-300' : ''
                            }`}
                            title="Urutkan"
                          >
                            <span>{col.header}</span>
                          </button>
                          <span className="print:hidden inline-flex flex-col leading-none shrink-0 -space-y-0.5">
                            <button
                              type="button"
                              aria-label={`Urutkan ${col.header} naik`}
                              title="Naik"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleToggleSort(col, 'asc');
                              }}
                              className={`text-[8px] leading-[8px] px-0.5 cursor-pointer transition-colors ${
                                isSorted && sortDir === 'asc'
                                  ? 'text-amber-700 dark:text-amber-300'
                                  : 'text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200'
                              }`}
                            >
                              ▲
                            </button>
                            <button
                              type="button"
                              aria-label={`Urutkan ${col.header} turun`}
                              title="Turun"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleToggleSort(col, 'desc');
                              }}
                              className={`text-[8px] leading-[8px] px-0.5 cursor-pointer transition-colors ${
                                isSorted && sortDir === 'desc'
                                  ? 'text-amber-700 dark:text-amber-300'
                                  : 'text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200'
                              }`}
                            >
                              ▼
                            </button>
                          </span>
                        </div>
                      ) : (
                        <span>{col.header}</span>
                      )}

                      {canFilter && (
                        <button
                          type="button"
                          onClick={() =>
                            setOpenFilterKey((prev) => (prev === col.key ? null : col.key))
                          }
                          title={`Filter ${col.header}`}
                          className={`print:hidden p-0.5 rounded hover:bg-slate-200 dark:hover:bg-white/[0.08] cursor-pointer ${
                            hasFilter
                              ? 'text-amber-700 dark:text-amber-300'
                              : 'text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200'
                          }`}
                        >
                          <FlaticonIcon name="search" size="xs" />
                        </button>
                      )}
                    </div>

                    {openFilterKey === col.key && canFilter && (
                      <div className="mt-1.5 relative flex items-center">
                        <input
                          type="text"
                          value={colFilters[col.key] || ''}
                          onChange={(e) => {
                            setColFilters((prev) => ({ ...prev, [col.key]: e.target.value }));
                            setCurrentPage(1);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              setOpenFilterKey(null);
                            }
                          }}
                          placeholder={`Filter ${col.header}`}
                          autoFocus
                          className="w-full min-w-[96px] pl-2 pr-6 py-1 rounded-md bg-white dark:bg-[#0b1220] border border-amber-500/60 text-[11px] font-normal text-[#0f172a] dark:text-[#f8fafc] focus:outline-none"
                        />
                        {(colFilters[col.key] || '').length > 0 && (
                          <button
                            type="button"
                            title="Hapus filter kolom"
                            onClick={() => {
                              setColFilters((prev) => ({ ...prev, [col.key]: '' }));
                              setCurrentPage(1);
                            }}
                            className="absolute right-1.5 text-[11px] text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                          >
                            ×
                          </button>
                        )}
                      </div>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60 text-slate-700 dark:text-slate-200">
            {viewMode === 'scroll' && !isPrinting ? (
              <>
                {paddingTop > 0 && (
                  <tr>
                    <td
                      colSpan={visibleColumns.length}
                      style={{ height: `${paddingTop}px`, padding: 0 }}
                    />
                  </tr>
                )}
                {virtualRows.map((vRow) => {
                  const row = displayData[vRow.index];
                  return (
                    <MemoTableRow
                      key={getRowKey(row, vRow.index)}
                      row={row}
                      rowIndex={vRow.index}
                      dataIndex={vRow.index}
                      density={density}
                      measureRef={rowVirtualizer.measureElement}
                      visibleColumns={visibleColumns}
                      onRowClick={onRowClick}
                    />
                  );
                })}
                {paddingBottom > 0 && (
                  <tr>
                    <td
                      colSpan={visibleColumns.length}
                      style={{ height: `${paddingBottom}px`, padding: 0 }}
                    />
                  </tr>
                )}
              </>
            ) : displayData.length === 0 ? (
              <tr>
                <td colSpan={visibleColumns.length} className="p-4">
                  <EmptyState
                    compact
                    icon="search"
                    title="Tidak ada baris sesuai filter"
                    description="Ubah kata kunci filter kolom untuk melihat data lainnya."
                    actionLabel={activeColFilterEntries.length > 0 ? 'Reset Filter' : undefined}
                    actionIcon="refresh"
                    onAction={
                      activeColFilterEntries.length > 0
                        ? () => {
                            setColFilters({});
                            setOpenFilterKey(null);
                            setCurrentPage(1);
                          }
                        : undefined
                    }
                  />
                </td>
              </tr>
            ) : (
              displayData.map((row, idx) => (
                <MemoTableRow
                  key={getRowKey(row, pageStartIdx + idx)}
                  row={row}
                  rowIndex={pageStartIdx + idx}
                  density={density}
                  visibleColumns={visibleColumns}
                  onRowClick={onRowClick}
                />
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination Footer */}
      {showTableControls && viewMode === 'page' && processedData.length > 0 && (
        <div className="print:hidden no-print flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-50 dark:bg-[#182336] border-t border-slate-200 dark:border-slate-700/60 text-[11px] text-[#475569] dark:text-slate-400">
          <span className="tabular-nums">
            {pageStartIdx + 1}–{Math.min(pageStartIdx + safePageSize, processedData.length)} dari{' '}
            {processedData.length.toLocaleString('id-ID')} · Hal. {clampedPage}/{totalPages}
          </span>

          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={clampedPage <= 1}
              onClick={() => setCurrentPage(1)}
              className="px-2 py-0.5 rounded-md bg-white dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:text-[#0f172a] dark:hover:text-[#f8fafc] cursor-pointer"
            >
              First
            </button>
            <button
              type="button"
              disabled={clampedPage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              className="px-2 py-0.5 rounded-md bg-white dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:text-[#0f172a] dark:hover:text-[#f8fafc] cursor-pointer"
            >
              Prev
            </button>

            {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
              const startPage = Math.max(1, Math.min(clampedPage - 2, totalPages - 4));
              const pNum = startPage + i;
              if (pNum > totalPages) return null;
              return (
                <button
                  key={pNum}
                  type="button"
                  onClick={() => setCurrentPage(pNum)}
                  className={`px-2 py-0.5 rounded-md border font-semibold tabular-nums cursor-pointer ${
                    pNum === clampedPage
                      ? 'bg-[#f59e0b] border-[#f59e0b] text-[#0f172a]'
                      : 'bg-white dark:bg-[#0b1220] border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:text-[#0f172a] dark:hover:text-white'
                  }`}
                >
                  {pNum}
                </button>
              );
            })}

            <button
              type="button"
              disabled={clampedPage >= totalPages}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              className="px-2 py-0.5 rounded-md bg-white dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:text-[#0f172a] dark:hover:text-[#f8fafc] cursor-pointer"
            >
              Next
            </button>
            <button
              type="button"
              disabled={clampedPage >= totalPages}
              onClick={() => setCurrentPage(totalPages)}
              className="px-2 py-0.5 rounded-md bg-white dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:text-[#0f172a] dark:hover:text-[#f8fafc] cursor-pointer"
            >
              Last
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export const VirtualTable = React.memo(VirtualTableInner) as typeof VirtualTableInner;
