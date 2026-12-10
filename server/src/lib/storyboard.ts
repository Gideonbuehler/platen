import type { VideoStoryboard } from '@platen/shared';

/**
 * Storyboards: a video's frames, small and evenly spaced, tiled into one
 * picture the phone shows above the finger while it scrubs.
 *
 * Frame i stands for the stretch of video from i·interval to (i+1)·interval
 * and is taken from the middle of it, so the frame a finger lands on is never
 * more than half an interval from the time under it.
 */

/** Most frames one storyboard holds. */
export const STORYBOARD_MAX_FRAMES = 100;

/**
 * Frames are never closer together than this. A 3-second clip gets 30, which
 * is already one per pixel or two of seek bar, not 100 that look the same.
 */
export const STORYBOARD_MIN_INTERVAL_MS = 100;

/** Longest edge of one frame, in pixels: 160 × 90 for a landscape video. */
export const STORYBOARD_FRAME_EDGE = 160;

/** Frames per row of the tiled image. */
export const STORYBOARD_COLUMNS = 10;

/**
 * Past this length the frames are further apart than a phone video's
 * keyframes (about a second), so seeking to each one decodes less of the
 * video than reading all of it through once. Below it, it is the other way.
 */
export const STORYBOARD_SEEK_AFTER_MS = 120_000;

export interface StoryboardPlan {
  frameCount: number;
  intervalMs: number;
  /** Seek to each frame on its own (long videos), or decode the video once. */
  mode: 'seek' | 'decode';
}

/** How many frames a video of this length gets, and how far apart; null when its length is not known. */
export function planStoryboard(durationMs: number | null): StoryboardPlan | null {
  if (durationMs === null || !Number.isFinite(durationMs) || durationMs <= 0) return null;
  const frameCount = Math.max(
    1,
    Math.min(STORYBOARD_MAX_FRAMES, Math.floor(durationMs / STORYBOARD_MIN_INTERVAL_MS)),
  );
  return {
    frameCount,
    intervalMs: durationMs / frameCount,
    mode: durationMs > STORYBOARD_SEEK_AFTER_MS ? 'seek' : 'decode',
  };
}

/** The time, in seconds, frame `index` is taken from: the middle of its stretch. */
export function storyboardFrameSeconds(index: number, intervalMs: number): number {
  return ((index + 0.5) * intervalMs) / 1000;
}

/**
 * Frames per second that, started half an interval in, land on every frame's
 * time in turn: what ffmpeg's fps filter is given when decoding straight through.
 */
export function storyboardFps(intervalMs: number): number {
  return 1000 / intervalMs;
}

/** How `frameCount` frames of one size are tiled: rows of up to ten, from the top left. */
export function storyboardLayout(
  frameCount: number,
  frameWidth: number,
  frameHeight: number,
  intervalMs: number,
): VideoStoryboard {
  const columns = Math.max(1, Math.min(STORYBOARD_COLUMNS, frameCount));
  return {
    columns,
    rows: Math.max(1, Math.ceil(frameCount / columns)),
    frameCount,
    frameWidth,
    frameHeight,
    intervalMs,
  };
}

/** Where frame `index` sits in the tiled image, in pixels. */
export function storyboardTile(
  index: number,
  layout: Pick<VideoStoryboard, 'columns' | 'frameWidth' | 'frameHeight'>,
): { left: number; top: number } {
  return {
    left: (index % layout.columns) * layout.frameWidth,
    top: Math.floor(index / layout.columns) * layout.frameHeight,
  };
}

/**
 * Fills gaps left by frames ffmpeg could not write (a seek past the last
 * frame, a damaged stretch) with the nearest frame before them, or after them
 * at the start, so every slot still shows something from about that time.
 * Null when there is no frame at all.
 */
export function fillMissingFrames<T>(frames: (T | null)[]): T[] | null {
  const first = frames.find((frame): frame is T => frame !== null);
  if (first === undefined) return null;
  let last: T = first;
  return frames.map((frame) => {
    if (frame !== null) last = frame;
    return last;
  });
}
