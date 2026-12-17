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
  return labelForDay(cameraDay(takenAt, offset), today);
}

/** The camera's wall-clock date as one number, yyyymmdd: cheap to compare and to key a cache by. */
function cameraDay(takenAt: string, offset: string | null): number {
  let ms = Date.parse(takenAt);

  if (offset) {
    const match = /^([+-])(\d{2}):?(\d{2})$/.exec(offset);
    if (match) {
      const sign = match[1] === '-' ? -1 : 1;
      ms += sign * (Number(match[2]) * 60 + Number(match[3])) * 60_000;
    }
  }

  const date = new Date(ms);
  return date.getUTCFullYear() * 10_000 + (date.getUTCMonth() + 1) * 100 + date.getUTCDate();
}

// Made once: building a formatter is most of what toLocaleDateString costs on
// Hermes, and a grid used to pay it for every photo on every rebuild.
let withYear: Intl.DateTimeFormat | null = null;
let withoutYear: Intl.DateTimeFormat | null = null;

function labelForDay(day: number, today: Date): string {
  if (!Number.isFinite(day)) return 'Invalid Date';
  const year = Math.floor(day / 10_000);
  const month = Math.floor(day / 100) % 100;
  const date = day % 100;

  if (year === today.getFullYear() && month === today.getMonth() + 1 && date === today.getDate()) return 'Today';

  const sameYear = year === today.getFullYear();
  const format = sameYear
    ? (withoutYear ??= new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric', timeZone: 'UTC' }))
    : (withYear ??= new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }));
  const noon = new Date(0);
  noon.setUTCFullYear(year, month - 1, date);
  noon.setUTCHours(12);
  return format.format(noon);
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
  // Each day is labelled once, not once per photo: this runs for the whole
  // library whenever it grows or the column count changes.
  let lastDay = -1;
  for (const asset of assets) {
    const dayNumber = cameraDay(asset.takenAt, asset.takenAtOffset);
    if (dayNumber === lastDay) {
      day.push(asset);
      continue;
    }
    lastDay = dayNumber;
    const next = labelForDay(dayNumber, today);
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
