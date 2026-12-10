/**
 * Keeping the viewer's pages lined up.
 *
 * On Android a page change snaps once, as the finger lifts. Anything that cuts
 * that snap short (the scroll view handing the touch to a gesture, a second
 * finger, the UI thread stalling while a video player was built) left the
 * strip resting between two photos, with part of each showing, and nothing
 * snapped it again. The viewer now checks wherever the strip comes to rest.
 */

/** Within this of a page's start, the strip counts as resting on that page. */
const ALIGNED_WITHIN = 1;
/** Quiet this long after the last movement, the strip has come to rest. */
export const PAGER_REST_MS = 350;
/** A finger still down this long without moving: its release was lost, align anyway. */
export const PAGER_HELD_MS = 1500;

/** The page nearest to where the strip is, and whether it is resting exactly on it. */
export function settlePage(offset: number, pageWidth: number, count: number): { index: number; aligned: boolean } {
  if (count <= 0 || pageWidth <= 0) return { index: 0, aligned: true };
  const index = Math.max(0, Math.min(count - 1, Math.round(offset / pageWidth)));
  return { index, aligned: Math.abs(offset - index * pageWidth) < ALIGNED_WITHIN };
}

/**
 * What to do once the strip has been still for a moment: nothing while a
 * finger is on it (unless it has been still so long the lift was lost), else
 * line it up.
 */
export function pagerCheck(dragging: boolean, sinceLastMove: number): 'wait' | 'align' {
  return dragging && sinceLastMove < PAGER_HELD_MS ? 'wait' : 'align';
}
