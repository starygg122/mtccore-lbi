import React, { useRef } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { SkeletonTableRows } from './SkeletonShimmer';
import { EmptyState } from './EmptyState';
import type { FlaticonName } from './FlaticonIcon';

export interface VirtualColumn<T> {
  key: string;
  header: string;
  width?: string;
  align?: 'left' | 'center' | 'right';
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
}

/**
 * Tabel tervirtualisasi berbasis `@tanstack/react-virtual` bergaya Dark Luxury Obsidian.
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
}: VirtualTableProps<T>) {
  const parentRef = useRef<HTMLDivElement | null>(null);

  const rowVirtualizer = useVirtualizer({
    count: data.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => estimateRowHeight,
    overscan: 8,
  });

  if (isLoading) {
    return (
      <div
        className={`bg-[#0E1117] rounded-2xl border border-white/[0.08] overflow-x-auto shadow-[var(--shadow-luxury-card)] ${className}`}
      >
        <table className="w-full text-left border-collapse text-xs tabular-nums">
          <thead>
            <tr className="bg-[#141821] border-b border-white/[0.08] text-[#A1A1AA]">
              {columns.map((col) => (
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
            <SkeletonTableRows rows={skeletonRows} columns={columns.length} />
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
  const paddingTop = virtualRows.length > 0 ? virtualRows[0].start : 0;
  const paddingBottom =
    virtualRows.length > 0
      ? rowVirtualizer.getTotalSize() - virtualRows[virtualRows.length - 1].end
      : 0;

  return (
    <div
      className={`bg-[#0E1117] rounded-2xl border border-white/[0.08] shadow-[var(--shadow-luxury-card)] overflow-hidden ${className}`}
    >
      <div
        ref={parentRef}
        className={`overflow-auto overscroll-contain ${maxHeightClass} lenis-scroller`}
      >
        <table className="w-full text-left border-collapse text-xs tabular-nums">
          <thead className="sticky top-0 z-10 bg-[#141821] border-b border-white/[0.08]">
            <tr className="text-[#A1A1AA]">
              {columns.map((col) => (
                <th
                  key={col.key}
                  style={col.width ? { width: col.width } : undefined}
                  className={`py-3 px-4 font-semibold whitespace-nowrap ${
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
          <tbody className="divide-y divide-white/[0.06] text-[#E4E4E7]">
            {paddingTop > 0 && (
              <tr>
                <td colSpan={columns.length} style={{ height: `${paddingTop}px`, padding: 0 }} />
              </tr>
            )}
            {virtualRows.map((vRow) => {
              const row = data[vRow.index];
              return (
                <tr
                  key={getRowKey(row, vRow.index)}
                  data-index={vRow.index}
                  ref={rowVirtualizer.measureElement}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  className={`transition-colors duration-150 ${
                    onRowClick
                      ? 'hover:bg-[#141821] cursor-pointer'
                      : 'hover:bg-white/[0.03]'
                  }`}
                >
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      className={`py-3 px-4 ${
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
                <td colSpan={columns.length} style={{ height: `${paddingBottom}px`, padding: 0 }} />
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
