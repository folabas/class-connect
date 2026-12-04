'use client';

import { useState, type ReactNode } from 'react';

/**
 * Fixed-row-height virtual list. With 500+ participants, rendering every row
 * on each join/leave freezes low-end phones; this renders only the rows in
 * view plus a small overscan.
 */
export function VirtualList<T>({
  items,
  rowHeight,
  height,
  getKey,
  renderRow,
  overscan = 6,
  className,
}: {
  items: T[];
  rowHeight: number;
  height: number;
  getKey: (item: T) => string;
  renderRow: (item: T) => ReactNode;
  overscan?: number;
  className?: string;
}) {
  const [scrollTop, setScrollTop] = useState(0);

  const first = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
  const last = Math.min(items.length, Math.ceil((scrollTop + height) / rowHeight) + overscan);
  const visible = items.slice(first, last);

  return (
    <div
      className={className}
      style={{ height, overflowY: 'auto', position: 'relative' }}
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      role="list"
    >
      <div style={{ height: items.length * rowHeight, position: 'relative' }}>
        {visible.map((item, index) => (
          <div
            key={getKey(item)}
            role="listitem"
            style={{ position: 'absolute', top: (first + index) * rowHeight, left: 0, right: 0, height: rowHeight }}
          >
            {renderRow(item)}
          </div>
        ))}
      </div>
    </div>
  );
}
