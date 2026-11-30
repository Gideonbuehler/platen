import { rowAt, type GridRow } from './gridRows';

/**
 * Selecting in the grid: long-press a photo, then drag across others.
 *
 * A drag works like a gallery app's: it covers everything between the photo
 * it began on and the one under the finger, and going back shrinks it again.
 * Begun on a photo already selected, it deselects instead.
 *
 * Kept free of React Native imports so it can be unit-tested.
 */

export type DragMode = 'select' | 'deselect';

/** The selection while a drag covers `order[from]` to `order[to]`, on top of what was selected before it began. */
export function dragSelection(
  before: ReadonlySet<string>,
  order: readonly string[],
  from: number,
  to: number,
  mode: DragMode,
): Set<string> {
  const next = new Set(before);
  const [low, high] = from <= to ? [from, to] : [to, from];
  for (let i = Math.max(0, low); i <= Math.min(order.length - 1, high); i++) {
    if (mode === 'select') next.add(order[i]!);
    else next.delete(order[i]!);
  }
  return next;
}

/**
 * The photo under a point in the grid's scroll content, or null over a day
 * header. Below the last row counts as the last row. `y` counts from the top of the rows (below any list
 * header); `x` from the grid's left edge.
 */
export function assetAtPoint<T extends { id: string }>(
  rows: readonly GridRow<T>[],
  offsets: number[],
  x: number,
  y: number,
  tileSize: number,
  gap: number,
): T | null {
  if (rows.length === 0 || y < 0) return null;
  const row = rows[rowAt(offsets, y)];
  if (!row || row.kind !== 'photos') return null;
  const column = Math.floor(Math.max(0, x) / (tileSize + gap));
  // Past the last photo of a short row counts as that last photo.
  return row.assets[Math.min(column, row.assets.length - 1)] ?? null;
}
