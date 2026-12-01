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

// --- swiping down to close ------------------------------------------------------

/** How far down, as a share of the screen's height, the photo is fully "away". */
const DISMISS_FULL = 0.45;
/** How small the photo gets at full drag. */
const DISMISS_MIN_SCALE = 0.6;

/** 0 at rest, 1 once dragged far enough down; drives the shrinking and the fading backdrop. */
export function dismissProgress(dy: number, height: number): number {
  'worklet';
  return Math.min(1, Math.max(0, dy / (height * DISMISS_FULL)));
}

export function dismissScale(progress: number): number {
  'worklet';
  return 1 - progress * (1 - DISMISS_MIN_SCALE);
}

/**
 * Whether letting go closes the photo: dragged a seventh of the screen down,
 * or flicked downwards. A flick upwards, or one that barely moved, does not.
 */
export function shouldDismiss(dy: number, velocityY: number, height: number): boolean {
  'worklet';
  return dy > height * 0.14 || (velocityY > 800 && dy > 20);
}

/**
 * Where the photo is on screen mid-drag: its resting rectangle, scaled about
 * the frame's centre and moved with the finger. The closing animation starts
 * from exactly here, so letting go does not make the photo jump.
 */
export function draggedRect(
  rest: { x: number; y: number; width: number; height: number },
  frameWidth: number,
  frameHeight: number,
  dx: number,
  dy: number,
  scale: number,
): { x: number; y: number; width: number; height: number } {
  'worklet';
  const cx = frameWidth / 2;
  const cy = frameHeight / 2;
  return {
    x: cx + (rest.x - cx) * scale + dx,
    y: cy + (rest.y - cy) * scale + dy,
    width: rest.width * scale,
    height: rest.height * scale,
  };
}

// --- swiping up for the info panel -------------------------------------------------

/**
 * How far open the info panel is mid-drag: where it was when the finger came
 * down, moved by the drag (up opens, down closes), over the panel's height.
 */
export function infoProgress(start: number, dy: number, panelHeight: number): number {
  'worklet';
  return Math.min(1, Math.max(0, start - dy / Math.max(1, panelHeight)));
}

/**
 * Whether letting go leaves the panel open: a flick up, even a light one, or
 * a quarter of the way without a flick down. A short, easy swipe is enough.
 */
export function shouldOpenInfo(progress: number, velocityY: number): boolean {
  'worklet';
  if (velocityY < -300) return true;
  if (velocityY > 300) return false;
  return progress > 0.25;
}
