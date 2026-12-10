/**
 * Stepping through a video a frame at a time, as a phone's own gallery lets you.
 *
 * Neither the player nor Platen knows a video's frame rate, so steps are
 * thirtieths of a second, which is what phones record at unless set to 60
 * (where a step is two frames). Each step seeks to the middle of a frame: a
 * seek to a frame's very start can show the frame before it.
 */

export const DEFAULT_FPS = 30;

/** The frame showing at `time` seconds. */
export function frameAt(time: number, fps: number = DEFAULT_FPS): number {
  return Math.max(0, Math.floor(time * fps + 1e-3));
}

/** The time to seek to for a frame: its middle. */
export function frameTime(frame: number, fps: number = DEFAULT_FPS): number {
  return (frame + 0.5) / fps;
}

/** The last frame of a video `duration` seconds long (no end while its length is not known yet). */
export function lastFrameOf(duration: number, fps: number = DEFAULT_FPS): number {
  return duration > 0 ? Math.max(0, Math.ceil(duration * fps - 1e-3) - 1) : Number.MAX_SAFE_INTEGER;
}

/** The time to seek to for a frame, kept within the video. */
export function seekToFrame(frame: number, duration: number, fps: number = DEFAULT_FPS): number {
  const at = frameTime(Math.max(0, Math.min(lastFrameOf(duration, fps), frame)), fps);
  return duration > 0 ? Math.min(at, Math.max(0, duration - 0.001)) : at;
}

/** Where one frame on (`direction` 1) or back (-1) is, kept within the video. */
export function stepFrame(time: number, direction: 1 | -1, duration: number, fps: number = DEFAULT_FPS): number {
  return seekToFrame(frameAt(time, fps) + direction, duration, fps);
}

/** Pixels along the frame strip from one frame to the next. */
export const PX_PER_FRAME = 8;

/**
 * The frame a drag along the frame strip has reached. The strip moves with
 * the finger like a film strip, so dragging it left brings later frames to
 * the marker in the middle.
 */
export function jogFrame(startFrame: number, dragX: number, duration: number, pxPerFrame: number = PX_PER_FRAME, fps: number = DEFAULT_FPS): number {
  const moved = Math.round(-dragX / pxPerFrame) || 0;
  return Math.max(0, Math.min(lastFrameOf(duration, fps), startFrame + moved));
}

/** How tall a frame's mark on the strip is: tallest on each second, then every fifth frame. */
export function tickKind(frame: number, fps: number = DEFAULT_FPS): 'second' | 'fifth' | 'frame' {
  if (frame % fps === 0) return 'second';
  return frame % 5 === 0 ? 'fifth' : 'frame';
}

/** The time a touch `x` along a seek bar `width` wide stands for. */
export function seekTime(x: number, width: number, duration: number): number {
  if (width <= 0 || duration <= 0) return 0;
  return Math.max(0, Math.min(1, x / width)) * duration;
}

/** Played to the end, so play starts again from the beginning. */
export function atEnd(time: number, duration: number): boolean {
  return duration > 0 && time >= duration - 0.05;
}

/** "0:45", "12:03", "1:02:03": a video's length, to the second. */
export function formatClock(time: number): string {
  const whole = Math.max(0, Math.floor(time + 1e-3));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const seconds = String(whole % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`;
}

/** "1:03.14": minutes, seconds, and the frame within that second. */
export function formatFrameTime(time: number, fps: number = DEFAULT_FPS): string {
  const frame = frameAt(time, fps);
  const whole = Math.floor(frame / fps);
  const within = frame - whole * fps;
  const minutes = Math.floor(whole / 60);
  const seconds = whole % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}.${String(within).padStart(2, '0')}`;
}
