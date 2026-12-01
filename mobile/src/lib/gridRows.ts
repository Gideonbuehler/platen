/**
 * Lays a photo grid out as fixed-height rows, so the list can be virtualised
 * row by row and every row's position is known without measuring.
 *
 * Kept free of React Native imports so it can be unit-tested.
 */

export interface GridAsset {
  id: string;
  takenAt: string;
  takenAtOffset: string | null;
}

export type GridRow<T> =
  | { kind: 'header'; key: string; label: string }
  | { kind: 'photos'; key: string; label: string; assets: T[] };

/**
 * The camera's wall-clock date, matching what the web client shows.
 *
 * The server stores a true instant plus the offset the file recorded; shifting
 * by that offset and reading UTC fields reproduces the time on the camera, so
 * an evening photo does not slide into the next day for a viewer in another
 * timezone.
 */
export function dayLabel(takenAt: string, offset: string | null, today = new Date()): string {
  const instant = new Date(takenAt);
  let date = instant;

  if (offset) {
    const match = /^([+-])(\d{2}):?(\d{2})$/.exec(offset);
    if (match) {
      const sign = match[1] === '-' ? -1 : 1;
      const minutes = sign * (Number(match[2]) * 60 + Number(match[3]));
      date = new Date(instant.getTime() + minutes * 60_000);
    }
  }

  const isToday =
    date.getUTCFullYear() === today.getFullYear() &&
    date.getUTCMonth() === today.getMonth() &&
    date.getUTCDate() === today.getDate();
  if (isToday) return 'Today';

  return date.toLocaleDateString(undefined, {
    month: 'long',
    day: 'numeric',
    year: date.getUTCFullYear() === today.getFullYear() ? undefined : 'numeric',
    timeZone: 'UTC',
  });
}

/** Days as headers with their photos in rows of `columns`; or, ungrouped, rows only. */
export function buildRows<T extends GridAsset>(
  assets: T[],
  columns: number,
  groupByDate: boolean,
  today = new Date(),
): GridRow<T>[] {
  const rows: GridRow<T>[] = [];
  const pushRows = (label: string, items: T[], keyPrefix: string) => {
    for (let i = 0; i < items.length; i += columns) {
      rows.push({ kind: 'photos', key: `${keyPrefix}:${i}`, label, assets: items.slice(i, i + columns) });
    }
  };

  if (!groupByDate) {
    pushRows('', assets, 'all');
    return rows;
  }

  let label: string | null = null;
  let day: T[] = [];
  const flush = () => {
    if (label === null || day.length === 0) return;
    rows.push({ kind: 'header', key: `h:${label}:${rows.length}`, label });
    pushRows(label, day, `${label}:${rows.length}`);
  };
  for (const asset of assets) {
    const next = dayLabel(asset.takenAt, asset.takenAtOffset, today);
    if (next !== label) {
      flush();
      label = next;
      day = [];
    }
    day.push(asset);
  }
  flush();
  return rows;
}

/** Top of every row, from the top of the rows (add any list header yourself). */
export function rowOffsets(
  rows: GridRow<unknown>[],
  headerHeight: number,
  rowHeight: number,
): { offsets: number[]; total: number } {
  const offsets: number[] = [];
  let at = 0;
  for (const row of rows) {
    offsets.push(at);
    at += row.kind === 'header' ? headerHeight : rowHeight;
  }
  return { offsets, total: at };
}

/** Index of the row covering `offset` (binary search over sorted offsets). */
export function rowAt(offsets: number[], offset: number): number {
  let low = 0;
  let high = offsets.length - 1;
  if (high < 0) return -1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (offsets[mid]! <= offset) low = mid;
    else high = mid - 1;
  }
  return low;
}

/** Photos on one day, as the server counts them for the whole library. */
export interface DayCount {
  /** YYYY-MM-DD. */
  date: string;
  count: number;
}

/**
 * How tall the grid will be once every photo has loaded, from the server's
 * count of photos per day. The timeline loads in the background after the
 * first page; sized only to what had loaded, the scrollbar's track kept
 * growing under the finger, so dragging to the bottom early made the handle
 * slide back up as more arrived.
 */
export function expectedHeight(days: DayCount[], columns: number, headerHeight: number, rowHeight: number): number {
  let total = 0;
  for (const day of days) {
    if (day.count > 0) total += headerHeight + Math.ceil(day.count / columns) * rowHeight;
  }
  return total;
}

/** The day at `offset` in that expected layout, or null past its end. */
export function expectedDayAt(
  days: DayCount[],
  columns: number,
  headerHeight: number,
  rowHeight: number,
  offset: number,
): string | null {
  let at = 0;
  for (const day of days) {
    if (day.count <= 0) continue;
    at += headerHeight + Math.ceil(day.count / columns) * rowHeight;
    if (offset < at) return day.date;
  }
  return null;
}
