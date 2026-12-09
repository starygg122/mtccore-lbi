import React, { useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { SkeletonTableRows } from './SkeletonShimmer';
import { EmptyState } from './EmptyState';
import { FlaticonIcon, type FlaticonName } from './FlaticonIcon';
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
}

function extractAutoValue<T>(row: T, key: string): unknown {
  if (row && typeof row === 'object') {
    const rec = row as Record<string, unknown>;
    if (key in rec) return rec[key];
  }
  return undefined;
}

function defaultFilterText<T>(row: T, col: VirtualColumn<T>): string {
  if (col.filterValue) return String(col.filterValue(row) ?? '');
  const raw = extractAutoValue(row, col.key);
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'object') return JSON.stringify(raw);
  return String(raw);
}

function defaultSortVal<T>(row: T, col: VirtualColumn<T>): string | number {
  const raw = col.sortValue ? col.sortValue(row) : extractAutoValue(row, col.key);
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'number') return raw;
  if (typeof raw === 'boolean') return raw ? 1 : 0;
  return String(raw).toLowerCase();
}

/**
 * Tabel universal bergaya Dark Luxury Obsidian dengan dukungan:
 * - Dual mode: Gulir (Scroll Virtualized) & Halaman (Page)
 * - Custom Baris per Halaman (default 15, input angka bebas)
 * - Pilih Kolom (Kolom X/Y)
 * - Sorting & Filter per Nama Kolom
 */
export function VirtualTable<T>({
  data,
  columns,
  getRowKey,
  estimateRowHeight = 48,
  maxHeightClass = 'max-h-[540px]',
  isLoading = false,
  skeletonRows = 6,
  emptyTitle = 'Belum ada data',
  emptyDescription = 'Data akan tampil di sini setelah tersedia atau sesuai filter Anda.',
  emptyIcon = 'list',
  onRowClick,
  className = '',
  defaultViewMode = 'page',
  defaultPageSize = 15,
  showTableControls = true,
}: VirtualTableProps<T>) {
  const parentRef = useRef<HTMLDivElement | null>(null);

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
      rows = rows.filter((row) =>
        activeColFilterEntries.every(([key, q]) => {
          const col = columns.find((c) => c.key === key);
          if (!col) return true;
          return defaultFilterText(row, col).toLowerCase().includes(q.trim().toLowerCase());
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
    if (viewMode === 'scroll') return processedData;
    const start = (clampedPage - 1) * safePageSize;
    return processedData.slice(start, start + safePageSize);
  }, [processedData, viewMode, clampedPage, safePageSize]);

  const rowVirtualizer = useVirtualizer({
    count: displayData.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => estimateRowHeight,
    overscan: 8,
  });

  const handleApplyPageSize = (raw: string) => {
    setPageSizeInput(raw);
    const n = parseInt(raw, 10);
    if (Number.isFinite(n) && n >= 1 && n <= 5000) {
      setPageSize(n);
      setCurrentPage(1);
    }
  };

  const handleToggleSort = (col: VirtualColumn<T>, explicitDir?: 'asc' | 'desc') => {
    if (col.sortable === false || col.key === 'actions' || col.key === 'select') return;
    if (explicitDir) {
      setSortKey(col.key);
      setSortDir(explicitDir);
    } else if (sortKey === col.key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(col.key);
      setSortDir('asc');
    }
    setCurrentPage(1);
  };

  const toggleColumnVisibility = (key: string) => {
    setHiddenCols((prev) => {
      const nextHidden = !prev[key];
      const nextCount = columns.filter((c) => !(c.key === key ? nextHidden : prev[c.key])).length;
      if (nextCount < 1) return prev;
      return { ...prev, [key]: nextHidden };
    });
  };

  if (isLoading) {
    return (
      <div
        className={`bg-[#0E1117] rounded-2xl border border-white/[0.08] overflow-x-auto shadow-[var(--shadow-luxury-card)] ${className}`}
      >
        <table className="w-full text-left border-collapse text-xs tabular-nums">
          <thead>
            <tr className="bg-[#141821] border-b border-white/[0.08] text-[#A1A1AA]">
              {visibleColumns.map((col) => (
                <th
                  key={col.key}
                  style={col.width ? { width: col.width } : undefined}
                  className={`py-3.5 px-4 font-semibold ${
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
          <tbody className="divide-y divide-white/[0.06]">
            <SkeletonTableRows rows={skeletonRows} columns={visibleColumns.length} />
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
      className={`bg-[#0E1117] rounded-2xl border border-white/[0.08] shadow-[var(--shadow-luxury-card)] overflow-hidden ${className}`}
    >
      {showTableControls && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 bg-[#12161F] border-b border-white/[0.08] text-[11px]">
          <div className="flex flex-wrap items-center gap-2">
            {/* Dual Mode Toggle: Halaman (Page) vs Gulir (Scroll) */}
            <div className="inline-flex items-center rounded-lg bg-[#0B0D12] border border-white/[0.08] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('page')}
                className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                  viewMode === 'page'
                    ? 'bg-[#D4AF37] text-[#0B0D12]'
                    : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                }`}
              >
                Halaman
              </button>
              <button
                type="button"
                onClick={() => setViewMode('scroll')}
                className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                  viewMode === 'scroll'
                    ? 'bg-[#D4AF37] text-[#0B0D12]'
                    : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                }`}
              >
                Gulir
              </button>
            </div>

            {viewMode === 'page' && (
              <div className="inline-flex items-center gap-1.5 text-[#94A3B8]">
                <span>Baris:</span>
                <input
                  type="number"
                  min={1}
                  max={5000}
                  value={pageSizeInput}
                  onChange={(e) => handleApplyPageSize(e.target.value)}
                  onBlur={() => setPageSizeInput(String(safePageSize))}
                  aria-label="Baris per halaman"
                  className="w-14 px-2 py-1 rounded-lg bg-[#0B0D12] border border-white/[0.10] text-[#F8FAFC] font-semibold text-center tabular-nums focus:outline-none focus:border-[#D4AF37]/50"
                />
                <div className="hidden sm:inline-flex items-center gap-1">
                  {[15, 25, 50, 100].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => handleApplyPageSize(String(preset))}
                      className={`px-1.5 py-0.5 rounded text-[10px] font-medium cursor-pointer border ${
                        safePageSize === preset
                          ? 'bg-[#D4AF37]/15 border-[#D4AF37]/40 text-[#E8C670]'
                          : 'bg-[#0B0D12] border-white/[0.06] text-[#71717A] hover:text-[#CBD5E1]'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {activeColFilterEntries.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setColFilters({});
                  setOpenFilterKey(null);
                  setCurrentPage(1);
                }}
                className="px-2 py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-[#FCD34D] font-medium cursor-pointer"
              >
                Reset Filter Kolom ({activeColFilterEntries.length})
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[#94A3B8] tabular-nums">
              {processedData.length.toLocaleString('id-ID')} baris
              {processedData.length !== data.length ? ` (dari ${data.length.toLocaleString('id-ID')})` : ''}
            </span>

            {/* Pilih Kolom X/Y */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setColMenuOpen((p) => !p)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0B0D12] border border-white/[0.10] hover:border-[#D4AF37]/40 text-[#CBD5E1] font-medium cursor-pointer"
              >
                <FlaticonIcon name="list" size="xs" />
                <span className="tabular-nums">
                  Kolom {visibleColumns.length}/{columns.length}
                </span>
              </button>

              {colMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-52 max-h-64 overflow-y-auto rounded-xl bg-[#181C26] border border-white/[0.12] shadow-[var(--shadow-luxury-popover)] p-2 z-30 space-y-1">
                  <div className="flex items-center justify-between px-1.5 pb-1 border-b border-white/[0.08]">
                    <span className="text-[10px] font-semibold text-[#E8C670]">Tampilkan Kolom</span>
                    <button
                      type="button"
                      onClick={() => setHiddenCols({})}
                      className="text-[10px] text-[#94A3B8] hover:text-white cursor-pointer"
                    >
                      Semua
                    </button>
                  </div>
                  {columns.map((c) => {
                    const checked = !hiddenCols[c.key];
                    return (
                      <label
                        key={c.key}
                        className="flex items-center gap-2 px-1.5 py-1 rounded-lg hover:bg-white/[0.05] text-xs text-[#E4E4E7] cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleColumnVisibility(c.key)}
                          className="accent-[#D4AF37]"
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
          <thead className="sticky top-0 z-10 bg-[#141821] border-b border-white/[0.08]">
            <tr className="text-[#A1A1AA]">
              {visibleColumns.map((col) => {
                const isInteractive = col.key !== 'actions' && col.key !== 'select' && col.header.trim() !== '';
                const canSort = col.sortable ?? isInteractive;
                const canFilter = col.filterable ?? isInteractive;
                const isSorted = sortKey === col.key;
                const hasFilter = Boolean((colFilters[col.key] || '').trim());

                return (
                  <th
                    key={col.key}
                    style={col.width ? { width: col.width } : undefined}
                    className={`py-2.5 px-3.5 font-semibold whitespace-nowrap align-top ${
                      col.align === 'right'
                        ? 'text-right'
                        : col.align === 'center'
                        ? 'text-center'
                        : 'text-left'
                    }`}
                  >
                    <div
                      className={`inline-flex items-center gap-1.5 ${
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
                            className={`inline-flex items-center gap-1 hover:text-[#F8FAFC] cursor-pointer ${
                              isSorted ? 'text-[#E8C670]' : ''
                            }`}
                            title="Klik untuk urutkan naik/turun"
                          >
                            <span>{col.header}</span>
                          </button>
                          <span className="inline-flex flex-col leading-none shrink-0 -space-y-0.5">
                            <button
                              type="button"
                              aria-label={`Urutkan ${col.header} naik`}
                              title="Urutkan Naik (A–Z / 0–xxx)"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleToggleSort(col, 'asc');
                              }}
                              className={`text-[8px] leading-[8px] px-0.5 cursor-pointer transition-colors ${
                                isSorted && sortDir === 'asc'
                                  ? 'text-[#E8C670]'
                                  : 'text-[#52525B] hover:text-[#CBD5E1]'
                              }`}
                            >
                              ▲
                            </button>
                            <button
                              type="button"
                              aria-label={`Urutkan ${col.header} turun`}
                              title="Urutkan Turun (Z–A / xxx–0)"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleToggleSort(col, 'desc');
                              }}
                              className={`text-[8px] leading-[8px] px-0.5 cursor-pointer transition-colors ${
                                isSorted && sortDir === 'desc'
                                  ? 'text-[#E8C670]'
                                  : 'text-[#52525B] hover:text-[#CBD5E1]'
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
                          onClick={() => setOpenFilterKey((prev) => (prev === col.key ? null : col.key))}
                          title={`Filter kolom ${col.header}`}
                          className={`p-0.5 rounded hover:bg-white/[0.08] cursor-pointer ${
                            hasFilter ? 'text-[#E8C670]' : 'text-[#64748B] hover:text-[#CBD5E1]'
                          }`}
                        >
                          <FlaticonIcon name="search" size="xs" />
                        </button>
                      )}
                    </div>

                    {openFilterKey === col.key && canFilter && (
                      <div className="mt-1.5">
                        <input
                          type="text"
                          value={colFilters[col.key] || ''}
                          onChange={(e) => {
                            setColFilters((prev) => ({ ...prev, [col.key]: e.target.value }));
                            setCurrentPage(1);
                          }}
                          placeholder={`Filter ${col.header}...`}
                          autoFocus
                          className="w-full min-w-[96px] px-2 py-1 rounded-lg bg-[#0B0D12] border border-[#D4AF37]/40 text-[11px] font-normal text-[#F8FAFC] focus:outline-none"
                        />
                      </div>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06] text-[#E4E4E7]">
            {viewMode === 'scroll' ? (
              <>
                {paddingTop > 0 && (
                  <tr>
                    <td colSpan={visibleColumns.length} style={{ height: `${paddingTop}px`, padding: 0 }} />
                  </tr>
                )}
                {virtualRows.map((vRow) => {
                  const row = displayData[vRow.index];
                  return (
                    <tr
                      key={getRowKey(row, vRow.index)}
                      data-index={vRow.index}
                      ref={rowVirtualizer.measureElement}
                      onClick={onRowClick ? () => onRowClick(row) : undefined}
                      className={`transition-colors duration-150 ${
                        onRowClick ? 'hover:bg-[#141821] cursor-pointer' : 'hover:bg-white/[0.03]'
                      }`}
                    >
                      {visibleColumns.map((col) => (
                        <td
                          key={col.key}
                          className={`py-3 px-3.5 ${
                            col.align === 'right'
                              ? 'text-right'
                              : col.align === 'center'
                              ? 'text-center'
                              : 'text-left'
                          }`}
                        >
                          {col.render(row, vRow.index)}
                        </td>
                      ))}
                    </tr>
                  );
                })}
                {paddingBottom > 0 && (
                  <tr>
                    <td colSpan={visibleColumns.length} style={{ height: `${paddingBottom}px`, padding: 0 }} />
                  </tr>
                )}
              </>
            ) : displayData.length === 0 ? (
              <tr>
                <td colSpan={visibleColumns.length} className="py-8 text-center text-xs text-[#94A3B8]">
                  Tidak ada baris yang cocok dengan filter kolom saat ini.
                </td>
              </tr>
            ) : (
              displayData.map((row, idx) => (
                <tr
                  key={getRowKey(row, pageStartIdx + idx)}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  className={`transition-colors duration-150 ${
                    onRowClick ? 'hover:bg-[#141821] cursor-pointer' : 'hover:bg-white/[0.03]'
                  }`}
                >
                  {visibleColumns.map((col) => (
                    <td
                      key={col.key}
                      className={`py-3 px-3.5 ${
                        col.align === 'right'
                          ? 'text-right'
                          : col.align === 'center'
                          ? 'text-center'
                          : 'text-left'
                      }`}
                    >
                      {col.render(row, pageStartIdx + idx)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination Footer (Mode Halaman) */}
      {showTableControls && viewMode === 'page' && processedData.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 bg-[#12161F] border-t border-white/[0.08] text-[11px] text-[#94A3B8]">
          <span className="tabular-nums">
            Menampilkan {pageStartIdx + 1}–{Math.min(pageStartIdx + safePageSize, processedData.length)} dari{' '}
            {processedData.length.toLocaleString('id-ID')} baris (Hal. {clampedPage}/{totalPages})
          </span>

          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={clampedPage <= 1}
              onClick={() => setCurrentPage(1)}
              className="px-2 py-1 rounded-lg bg-[#0B0D12] border border-white/[0.08] disabled:opacity-40 hover:text-[#F8FAFC] cursor-pointer"
            >
              First
            </button>
            <button
              type="button"
              disabled={clampedPage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              className="px-2 py-1 rounded-lg bg-[#0B0D12] border border-white/[0.08] disabled:opacity-40 hover:text-[#F8FAFC] cursor-pointer"
            >
              Prev &lt;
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
                  className={`px-2.5 py-1 rounded-lg border font-semibold tabular-nums cursor-pointer ${
                    pNum === clampedPage
                      ? 'bg-[#D4AF37] border-[#D4AF37] text-[#0B0D12]'
                      : 'bg-[#0B0D12] border-white/[0.08] text-[#CBD5E1] hover:text-white'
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
              className="px-2 py-1 rounded-lg bg-[#0B0D12] border border-white/[0.08] disabled:opacity-40 hover:text-[#F8FAFC] cursor-pointer"
            >
              Next &gt;
            </button>
            <button
              type="button"
              disabled={clampedPage >= totalPages}
              onClick={() => setCurrentPage(totalPages)}
              className="px-2 py-1 rounded-lg bg-[#0B0D12] border border-white/[0.08] disabled:opacity-40 hover:text-[#F8FAFC] cursor-pointer"
            >
              Last
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
