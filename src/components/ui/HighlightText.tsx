import React from 'react';
import { findSmartHighlightRanges } from '../../lib/smartSearch';

interface HighlightTextProps {
  text: string | null | undefined;
  query: string | null | undefined;
  markClassName?: string;
}

const DEFAULT_MARK_CLASS =
  'bg-amber-200/80 dark:bg-amber-400/25 text-amber-950 dark:text-amber-100 rounded-[3px] px-0.5 font-semibold';

/**
 * Merender teks dengan highlight halus pada potongan yang cocok dengan pencarian cerdas
 * (termasuk pencarian multi-kata bebas urutan & typo-tolerant ringan).
 * Zero overhead saat query kosong.
 */
export const HighlightText: React.FC<HighlightTextProps> = React.memo(
  ({ text, query, markClassName = DEFAULT_MARK_CLASS }) => {
    const safeText = text ?? '';
    const trimmedQuery = query?.trim();
    if (!safeText || !trimmedQuery) {
      return <>{safeText}</>;
    }

    const ranges = findSmartHighlightRanges(safeText, trimmedQuery);
    if (ranges.length === 0) {
      return <>{safeText}</>;
    }

    const nodes: React.ReactNode[] = [];
    let cursor = 0;

    for (let i = 0; i < ranges.length; i++) {
      const { start, end } = ranges[i];
      if (start > cursor) {
        nodes.push(safeText.slice(cursor, start));
      }
      nodes.push(
        <mark key={`${start}-${end}-${i}`} className={markClassName}>
          {safeText.slice(start, end)}
        </mark>
      );
      cursor = end;
    }

    if (cursor < safeText.length) {
      nodes.push(safeText.slice(cursor));
    }

    return <>{nodes}</>;
  }
);

HighlightText.displayName = 'HighlightText';
