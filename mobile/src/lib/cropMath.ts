/**
 * The geometry behind the photo editor: rotating, flipping and cropping.
 *
 * The crop is kept as a rectangle in fractions of the photo as it is shown
 * (after rotating and flipping), so it means the same on the small preview
 * and on the full-size original it is finally cut from.
 *
 * Kept free of React Native imports so it can be unit-tested. `dragCrop` is a
 * worklet: the editor runs it on the UI thread, under the finger.
 */

/** Fractions of the shown photo, 0–1. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Rotation = 0 | 90 | 180 | 270;

/** Applied to the original in this order: flip (left to right), then rotate clockwise. */
export interface Orientation {
  rotation: Rotation;
  flipped: boolean;
}

export const FULL: Rect = { x: 0, y: 0, w: 1, h: 1 };
export const UPRIGHT: Orientation = { rotation: 0, flipped: false };

/** Which part of the crop box is being dragged. */
export type Handle = 'move' | 'tl' | 'tr' | 'bl' | 'br' | 'l' | 'r' | 't' | 'b';

function clamp(value: number, low: number, high: number): number {
  'worklet';
  return Math.min(high, Math.max(low, value));
}

/** The photo's size once rotated. */
export function orientedSize(width: number, height: number, rotation: Rotation): { width: number; height: number } {
  return rotation === 90 || rotation === 270 ? { width: height, height: width } : { width, height };
}

/** A quarter turn clockwise, taking the crop box round with the photo. */
export function rotateClockwise(orientation: Orientation, rect: Rect): { orientation: Orientation; rect: Rect } {
  return {
    orientation: { ...orientation, rotation: ((orientation.rotation + 90) % 360) as Rotation },
    rect: { x: 1 - rect.y - rect.h, y: rect.x, w: rect.h, h: rect.w },
  };
}

/**
 * Mirrors the photo as shown, left to right. Flipping a turned photo is the
 * same as flipping the original and turning it the other way, which keeps the
 * order "flip, then rotate" true.
 */
export function flipHorizontal(orientation: Orientation, rect: Rect): { orientation: Orientation; rect: Rect } {
  return {
    orientation: { flipped: !orientation.flipped, rotation: ((360 - orientation.rotation) % 360) as Rotation },
    rect: { ...rect, x: 1 - rect.x - rect.w },
  };
}

/**
 * A width:height ratio in pixels, as a ratio of the crop's fractions: a
 * square crop of a 4000×3000 photo is 0.75 by 1 of it.
 */
export function fractionRatio(pixelRatio: number, width: number, height: number): number {
  return (pixelRatio * height) / width;
}

/** The biggest box of this (fraction) ratio that fits, centred where the crop is now. */
export function fitRatio(rect: Rect, ratio: number): Rect {
  let w = Math.min(1, ratio);
  let h = w / ratio;
  if (h > 1) {
    h = 1;
    w = ratio;
  }
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  return { x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - h / 2, 0, 1 - h), w, h };
}

/**
 * The crop box after dragging `handle` by (dx, dy), in fractions of the photo.
 * With a ratio set, only the corners resize, and the box keeps its shape with
 * the opposite corner held still.
 */
export function dragCrop(start: Rect, handle: Handle, dx: number, dy: number, ratio: number | null, min: number): Rect {
  'worklet';
  if (handle === 'move') {
    return { ...start, x: clamp(start.x + dx, 0, 1 - start.w), y: clamp(start.y + dy, 0, 1 - start.h) };
  }

  const left = handle.includes('l');
  const right = handle.includes('r');
  const top = handle.includes('t');
  const bottom = handle.includes('b');

  if (ratio !== null && (left || right) && (top || bottom)) {
    const sx = right ? 1 : -1;
    const sy = bottom ? 1 : -1;
    const anchorX = right ? start.x : start.x + start.w;
    const anchorY = bottom ? start.y : start.y + start.h;
    const room = Math.min(right ? 1 - anchorX : anchorX, (bottom ? 1 - anchorY : anchorY) * ratio);
    const wanted = Math.max(start.w + sx * dx, (start.h + sy * dy) * ratio);
    const w = clamp(wanted, Math.min(room, Math.max(min, min * ratio)), room);
    const h = w / ratio;
    return { x: right ? anchorX : anchorX - w, y: bottom ? anchorY : anchorY - h, w, h };
  }

  let x0 = start.x;
  let x1 = start.x + start.w;
  let y0 = start.y;
  let y1 = start.y + start.h;
  if (left) x0 = clamp(x0 + dx, 0, x1 - min);
  if (right) x1 = clamp(x1 + dx, x0 + min, 1);
  if (top) y0 = clamp(y0 + dy, 0, y1 - min);
  if (bottom) y1 = clamp(y1 + dy, y0 + min, 1);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** The crop in whole pixels of a photo this size, never empty or past its edges. */
export function pixelCrop(
  rect: Rect,
  width: number,
  height: number,
): { originX: number; originY: number; width: number; height: number } {
  const originX = clamp(Math.round(rect.x * width), 0, width - 1);
  const originY = clamp(Math.round(rect.y * height), 0, height - 1);
  return {
    originX,
    originY,
    width: clamp(Math.round(rect.w * width), 1, width - originX),
    height: clamp(Math.round(rect.h * height), 1, height - originY),
  };
}

const EPSILON = 0.001;

export function isCropped(rect: Rect): boolean {
  return rect.x > EPSILON || rect.y > EPSILON || rect.w < 1 - EPSILON || rect.h < 1 - EPSILON;
}

export function isEdited(orientation: Orientation, rect: Rect): boolean {
  return orientation.rotation !== 0 || orientation.flipped || isCropped(rect);
}
