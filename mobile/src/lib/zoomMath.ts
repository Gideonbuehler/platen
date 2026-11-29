/**
 * Zoom and pan maths for the photo viewer.
 *
 * Every function is a worklet so the gesture handlers can call it on the UI
 * thread; the directive is an ordinary string anywhere else, which keeps this
 * testable under Node.
 */

export const MIN_SCALE = 1;
export const MAX_SCALE = 6;
export const DOUBLE_TAP_SCALE = 2.5;

export function clampScale(scale: number): number {
  'worklet';
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}

/**
 * Keeps a zoomed image covering its frame: at `scale`, the image can move at
 * most half of its extra size in either direction.
 */
export function clampTranslate(translate: number, scale: number, size: number): number {
  'worklet';
  const max = Math.max(0, (size * (scale - 1)) / 2);
  return Math.min(max, Math.max(-max, translate));
}

/**
 * The translation that keeps the point under the fingers where it is while
 * the scale changes. `focal` is measured from the frame's centre.
 */
export function zoomAbout(focal: number, translate: number, fromScale: number, toScale: number): number {
  'worklet';
  return focal - (focal - translate) * (toScale / fromScale);
}
