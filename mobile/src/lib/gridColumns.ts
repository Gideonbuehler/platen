/**
 * Photo grid sizing, kept free of React Native imports so it can be tested.
 *
 * Size is chosen as photos per row, the way the Photos apps do it: pinch out
 * for fewer, bigger photos, pinch in for more.
 */

export const COLUMN_CHOICES = [2, 3, 4, 5, 6] as const;
export const DEFAULT_COLUMNS = 3;

/** Snaps any number to the nearest allowed column count. */
export function clampColumns(value: number): number {
  let best: number = DEFAULT_COLUMNS;
  for (const choice of COLUMN_CHOICES) {
    if (Math.abs(choice - value) < Math.abs(best - value)) best = choice;
  }
  return best;
}

const MIN_COLUMNS = 2;
const MAX_COLUMNS = 6;

/**
 * How far the fingers spread (or close) past the size the grid is showing
 * before it steps to one photo fewer (or more) per row. The gap between
 * stepping out and back is what keeps a pinch held at the edge from
 * flickering between two layouts.
 */
export const PINCH_STEP_OUT = 1.28;
export const PINCH_STEP_IN = 1 / PINCH_STEP_OUT;

/**
 * The column count a pinch in progress asks for, one step at a time.
 *
 * `relative` is how big the fingers want the tiles, over how big they are in
 * the current layout: above 1 is spreading (fewer, bigger photos). Runs on the
 * UI thread during the gesture, hence the worklet directive.
 */
export function pinchStep(columns: number, relative: number): number {
  'worklet';
  if (relative >= PINCH_STEP_OUT && columns > MIN_COLUMNS) return columns - 1;
  if (relative <= PINCH_STEP_IN && columns < MAX_COLUMNS) return columns + 1;
  return columns;
}

/** True when `columns` cannot go further in the direction `relative` pinches. */
export function atPinchLimit(columns: number, relative: number): boolean {
  'worklet';
  return relative > 1 ? columns <= MIN_COLUMNS : columns >= MAX_COLUMNS;
}

/**
 * Tile edge for a row of `columns` with `gap` between tiles (none after the
 * last one), so a row fills the width exactly.
 */
export function tileSizeFor(width: number, columns: number, gap: number): number {
  return (width - gap * (columns - 1)) / columns;
}

/** Thumbnails are 320px on their long edge; bigger tiles look soft with them. */
export function wantsPreview(tileSize: number, pixelRatio: number): boolean {
  return tileSize * pixelRatio > 480;
}
