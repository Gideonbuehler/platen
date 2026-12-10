import type { VideoStoryboard } from '../types';
import { DEFAULT_FPS, frameAt, lastFrameOf, PX_PER_FRAME } from './frameStep';

/**
 * Showing a video's storyboard: the server's one image of small frames, evenly
 * spaced through the video and tiled in rows (server/src/lib/storyboard.ts).
 *
 * One frame is shown by drawing the whole image, scaled, inside a box the size
 * of one frame that clips the rest, and moving it so that frame is under the
 * box. Picking another frame only moves it, so the image is never loaded or
 * sized again while a finger scrubs.
 */

/** Which frame shows the video at `time` seconds: the one whose stretch of video holds it. */
export function storyboardFrameAt(time: number, board: VideoStoryboard): number {
  if (!(time > 0) || !(board.intervalMs > 0)) return 0;
  const frame = Math.floor((time * 1000) / board.intervalMs + 1e-6);
  return Math.max(0, Math.min(board.frameCount - 1, frame));
}

/** A frame drawn to fit inside `maxWidth` × `maxHeight` points, and the scale that takes. */
export function fitFrame(
  board: VideoStoryboard,
  maxWidth: number,
  maxHeight: number,
): { width: number; height: number; scale: number } {
  if (board.frameWidth <= 0 || board.frameHeight <= 0) return { width: 0, height: 0, scale: 0 };
  const scale = Math.min(maxWidth / board.frameWidth, maxHeight / board.frameHeight);
  return { width: board.frameWidth * scale, height: board.frameHeight * scale, scale };
}

/** A frame drawn `height` points tall, and the scale that takes. */
export function frameOfHeight(board: VideoStoryboard, height: number): { width: number; height: number; scale: number } {
  if (board.frameWidth <= 0 || board.frameHeight <= 0) return { width: 0, height: 0, scale: 0 };
  const scale = height / board.frameHeight;
  return { width: board.frameWidth * scale, height, scale };
}

/** How big the whole image is drawn when each frame is `scale` times its pixels. */
export function spriteSize(board: VideoStoryboard, scale: number): { width: number; height: number } {
  return { width: board.columns * board.frameWidth * scale, height: board.rows * board.frameHeight * scale };
}

/** How far to move the whole image, drawn at `scale`, to put frame `index` in the box. */
export function spriteOffset(index: number, board: VideoStoryboard, scale: number): { x: number; y: number } {
  const frame = Math.max(0, Math.min(board.frameCount - 1, Math.floor(index)));
  const column = frame % board.columns;
  const row = Math.floor(frame / board.columns);
  // `|| 0` keeps the first frame at 0 rather than -0.
  return { x: -column * board.frameWidth * scale || 0, y: -row * board.frameHeight * scale || 0 };
}

/**
 * Where a card `cardWidth` wide goes to sit centred over `x`, kept `margin`
 * inside a space `spaceWidth` wide (or against its left edge if too wide).
 */
export function previewLeft(x: number, cardWidth: number, spaceWidth: number, margin = 0): number {
  const centred = x - cardWidth / 2;
  return Math.max(margin, Math.min(spaceWidth - margin - cardWidth, centred));
}

export interface StripSlot {
  /** Which slot along the whole video this is; steady as the strip moves, for keys. */
  key: number;
  /** From the strip's left edge, in points. */
  left: number;
  width: number;
  /** The storyboard frame it shows. */
  frame: number;
}

/**
 * Storyboard frames laid along the frame strip, in place of its marks.
 *
 * The strip is film: the whole video laid out at PX_PER_FRAME points a frame,
 * with the frame showing under the marker in the middle. That film is cut into
 * slots `slotWidth` wide from the video's start, so as the strip moves the
 * slots move with it, and each shows the storyboard frame for the time at its
 * middle. Only slots at least partly in view are returned, and none before the
 * start or past the end.
 */
export function stripSlots(
  time: number,
  duration: number,
  stripWidth: number,
  slotWidth: number,
  board: VideoStoryboard,
  pxPerFrame: number = PX_PER_FRAME,
  fps: number = DEFAULT_FPS,
): StripSlot[] {
  if (stripWidth <= 0 || slotWidth <= 0) return [];
  // Where the film is under the marker, and where it ends.
  const at = frameAt(time, fps) * pxPerFrame + pxPerFrame / 2;
  const end = (lastFrameOf(duration, fps) + 1) * pxPerFrame;
  const viewStart = Math.max(0, at - stripWidth / 2);
  const viewEnd = Math.min(end, at + stripWidth / 2);

  const slots: StripSlot[] = [];
  for (let key = Math.floor(viewStart / slotWidth); key * slotWidth < viewEnd; key++) {
    const start = key * slotWidth;
    const width = Math.min(slotWidth, end - start);
    const middle = start + width / 2;
    slots.push({
      key,
      left: start - at + stripWidth / 2,
      width,
      frame: storyboardFrameAt(middle / pxPerFrame / fps, board),
    });
  }
  return slots;
}
