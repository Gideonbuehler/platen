/**
 * Lays a photo grid out as rows of known height, so the list can be virtualised
 * row by row and every row's position is known without measuring.
 * Every photo is the same square.
 *
 * Kept free of React Native imports so it can be unit-tested.
 */

export interface GridAsset {
  id: string;
  takenAt: string;
  takenAtOffset: string | null;
  exif?: { city?: string | null; state?: string | null; country?: string | null } | null;
}

export type GridRow<T> =
  | { kind: 'header'; key: string; label: string; place: string }
  | {
      kind: 'photos';
      key: string;
      label: string;
      place: string;
      assets: T[];
    };

/** Where most of these photos were taken: the city, or failing that the wider place. */
export function placeOf(assets: readonly GridAsset[]): string {
  const counts = new Map<string, number>();
  let best = '';
  for (const { exif } of assets) {
    const place = exif?.city || exif?.state || exif?.country;
    if (!place) continue;
    const count = (counts.get(place) ?? 0) + 1;
    counts.set(place, count);
    if (count > (counts.get(best) ?? 0)) best = place;
  }
  return best;
}

/** The camera's wall clock when it was taken, in the date's UTC fields. */
function wallClock(takenAt: string, offset: string | null): Date {
  const instant = new Date(takenAt);
  const match = offset ? /^([+-])(\d{2}):?(\d{2})$/.exec(offset) : null;
  if (!match) return instant;
  const sign = match[1] === '-' ? -1 : 1;
  return new Date(instant.getTime() + sign * (Number(match[2]) * 60 + Number(match[3])) * 60_000);
}

/** "Jun", or "Jun 2024" in another year: the scrollbar's handle. */
export function monthLabel(takenAt: string, offset: string | null, today = new Date()): string {
  const date = wallClock(takenAt, offset);
  return date.toLocaleDateString(undefined, {
    month: 'short',
    year: date.getUTCFullYear() === today.getFullYear() ? undefined : 'numeric',
    timeZone: 'UTC',
  });
}

/**
 * The camera's wall-clock date, matching what the web client shows.
 *
 * The server stores a true instant plus the offset the file recorded; shifting
 * by that offset and reading UTC fields reproduces the time on the camera, so
 * an evening photo does not slide into the next day for a viewer in another
 * timezone.
 */
export function dayLabel(takenAt: string, offset: string | null, today = new Date()): string {
  const date = wallClock(takenAt, offset);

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
  const pushRows = (label: string, place: string, items: T[], keyPrefix: string) => {
    for (let i = 0; i < items.length; i += columns) {
      rows.push({ kind: 'photos', key: `${keyPrefix}:${i}`, label, place, assets: items.slice(i, i + columns) });
    }
  };

  if (!groupByDate) {
    pushRows('', '', assets, 'all');
    return rows;
  }

  let label: string | null = null;
  let day: T[] = [];
  const flush = () => {
    if (label === null || day.length === 0) return;
    const place = placeOf(day);
    rows.push({ kind: 'header', key: `h:${label}:${rows.length}`, label, place });
    pushRows(label, place, day, `${label}:${rows.length}`);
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
 * The days (newest first) still to load, past the photos already here. Those
 * are laid out exactly; only what comes after them has to be guessed at.
 */
export function daysToCome(days: DayCount[], loaded: readonly GridAsset[]): DayCount[] {
  const key = (asset: GridAsset) => wallClock(asset.takenAt, asset.takenAtOffset).toISOString().slice(0, 10);
  const last = loaded[loaded.length - 1];
  if (!last) return days;
  const reached = key(last);
  let there = 0;
  while (there < loaded.length && key(loaded[loaded.length - 1 - there]!) === reached) there++;
  return days
    .filter((day) => day.date <= reached)
    .map((day) => (day.date === reached ? { ...day, count: Math.max(0, day.count - there) } : day));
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
