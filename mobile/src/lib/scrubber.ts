/**
 * Where the grid's scrollbar handle sits.
 *
 * A worklet taking plain numbers, called from inside each animated style with
 * the shared values read there. Reanimated only redraws a style when a shared
 * value read directly in it changes: one read inside a helper function is
 * invisible to it, which is why the handle used to stand still while the grid
 * scrolled and only jumped when it was grabbed or let go.
 */
export function handleOffset(trackHeight: number, handleHeight: number, scroll: number, maxScroll: number): number {
  'worklet';
  const travel = Math.max(1, trackHeight - handleHeight);
  const fraction = maxScroll > 0 ? Math.min(1, Math.max(0, scroll / maxScroll)) : 0;
  return fraction * travel;
}

/** The scroll position for a finger at `y` on the track: the handle's centre follows it. */
export function scrollForTouch(y: number, trackHeight: number, handleHeight: number, maxScroll: number): number {
  'worklet';
  const travel = Math.max(1, trackHeight - handleHeight);
  const fraction = Math.min(1, Math.max(0, (y - handleHeight / 2) / travel));
  return fraction * maxScroll;
}

/** How recently the grid must have moved by itself to be taken as still moving. */
export const COASTING_MS = 120;

/**
 * Whether the grid is still moving by itself (a fling coasting on) when the
 * handle is grabbed: it moved within the last few frames.
 */
export function isCoasting(lastMovedAt: number, now: number): boolean {
  'worklet';
  return lastMovedAt > 0 && now - lastMovedAt < COASTING_MS;
}
