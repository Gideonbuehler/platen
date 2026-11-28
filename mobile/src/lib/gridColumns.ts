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

/**
 * Columns after a pinch ends. `scale` is the gesture's final scale: above 1 is
 * spreading the fingers (zoom in, fewer columns). A big pinch moves two steps.
 */
export function columnsAfterPinch(columns: number, scale: number): number {
  let steps = 0;
  if (scale >= 1.8) steps = -2;
  else if (scale >= 1.25) steps = -1;
  else if (scale <= 0.55) steps = 2;
  else if (scale <= 0.8) steps = 1;

  const index = COLUMN_CHOICES.indexOf(clampColumns(columns) as (typeof COLUMN_CHOICES)[number]);
  const next = Math.max(0, Math.min(COLUMN_CHOICES.length - 1, index + steps));
  return COLUMN_CHOICES[next]!;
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
