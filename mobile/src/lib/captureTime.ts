/**
 * When a photo on the phone was taken, as far as the phone's gallery knows.
 *
 * The gallery has no date for some files (saved from apps, copied over a
 * cable) and reports zero, which reads as 1 January 1970. That is no date at
 * all: the modification time is the next best, and with neither the server
 * works one out itself (from the photo's metadata or its filename).
 *
 * Kept free of React Native imports so it can be unit-tested.
 */

/** Before this, a time is a clock's zero rather than a photo. */
const EARLIEST = Date.UTC(1971, 0, 1);
const FUTURE_SLACK_MS = 2 * 24 * 60 * 60 * 1000;

export function isPlausibleTime(ms: number | null | undefined, now = Date.now()): ms is number {
  return typeof ms === 'number' && Number.isFinite(ms) && ms >= EARLIEST && ms <= now + FUTURE_SLACK_MS;
}

/** Milliseconds since 1970 when the photo was taken, or null when the phone does not know. */
export function phoneCaptureTime(
  creationTime: number | null | undefined,
  modificationTime: number | null | undefined,
  now = Date.now(),
): number | null {
  if (isPlausibleTime(creationTime, now)) return creationTime;
  if (isPlausibleTime(modificationTime, now)) return modificationTime;
  return null;
}
