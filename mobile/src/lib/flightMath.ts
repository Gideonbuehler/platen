/**
 * Where the photo that flies between a grid tile and the full screen is
 * drawn, as transforms (src/components/FlyingPhoto.tsx).
 *
 * The flying photo used to be moved by animating its left, top, width and
 * height. On the old architecture those reach the screen a frame or more after
 * opacity and transforms do, which go straight to the native view: so when a
 * swipe let go, the flying photo turned visible a frame before it moved to
 * where the finger had left the photo, and showed for that frame wherever it
 * was last (full size, mid-screen) — the jump at the start of closing. Every
 * change of size also made the image reload at the new size while it moved.
 *
 * Now nothing is ever resized: a frame the size of the screen is moved and
 * stretched onto the rectangle the photo should fill, clipping to it, and the
 * photo inside is stretched back so it shows unstretched, covering that
 * rectangle as a grid tile does. All of it is opacity and transforms.
 *
 * Every function is a worklet; the directive is an ordinary string under Node,
 * which keeps this testable.
 */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FrameTransform {
  translateX: number;
  translateY: number;
  scaleX: number;
  scaleY: number;
}

/** Below this a side is treated as this, so nothing divides by zero. */
const MIN_SIDE = 0.5;

/** Where a photo of this shape sits when it fills a screen this size. */
export function fitRect(aspect: number, screenWidth: number, screenHeight: number): Rect {
  'worklet';
  const width = Math.min(screenWidth, screenHeight * aspect);
  const height = width / aspect;
  return { x: (screenWidth - width) / 2, y: (screenHeight - height) / 2, width, height };
}

/**
 * Moves and stretches a frame of `frameWidth` × `frameHeight`, laid out at the
 * origin, onto `rect`. As React Native transforms, which apply about the
 * view's centre: translate first, then scale.
 */
export function frameOnto(rect: Rect, frameWidth: number, frameHeight: number): FrameTransform {
  'worklet';
  const width = Math.max(rect.width, MIN_SIDE);
  const height = Math.max(rect.height, MIN_SIDE);
  return {
    translateX: rect.x + width / 2 - frameWidth / 2,
    translateY: rect.y + height / 2 - frameHeight / 2,
    scaleX: width / frameWidth,
    scaleY: height / frameHeight,
  };
}

/**
 * The scale at which something `width` × `height` covers `rect`, cropping what
 * spills over: how a grid tile draws its photo.
 */
export function coverScale(rect: Rect, width: number, height: number): number {
  'worklet';
  return Math.max(rect.width / Math.max(width, MIN_SIDE), rect.height / Math.max(height, MIN_SIDE));
}

/**
 * For a layer centred in a frame placed with `frameOnto(rect, …)`: the
 * scale, about its own centre, that undoes the frame's stretch and leaves it
 * drawn at `scale` of its own size, centred on `rect`.
 */
export function layerScale(
  rect: Rect,
  frameWidth: number,
  frameHeight: number,
  scale: number,
): { scaleX: number; scaleY: number } {
  'worklet';
  return {
    scaleX: (scale * frameWidth) / Math.max(rect.width, MIN_SIDE),
    scaleY: (scale * frameHeight) / Math.max(rect.height, MIN_SIDE),
  };
}
