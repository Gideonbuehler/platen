/**
 * Telling a real capture time from a placeholder, and finding one in a
 * filename when the file itself has none.
 *
 * A clock that was never set, a video muxer that wrote zero, a phone whose
 * gallery has no date for a file: all of these come out as midnight on
 * 1 January 1970 (or 1904, QuickTime's zero), and a photo dated that way sits
 * at the very bottom of the timeline, decades from where it belongs.
 */

/** Before this, a date is a zero rather than a photo: 1970 and 1904 are clocks' zeros. */
const EARLIEST = Date.UTC(1971, 0, 1);
/** Clocks run fast and time zones differ, but not by more than this. */
const FUTURE_SLACK_MS = 2 * 24 * 60 * 60 * 1000;

/** A date that can be a real capture time: after 1970 and not in the future. */
export function isPlausibleCaptureTime(date: Date | null | undefined, now = Date.now()): date is Date {
  if (!date) return false;
  const ms = date.getTime();
  return Number.isFinite(ms) && ms >= EARLIEST && ms <= now + FUTURE_SLACK_MS;
}

/** The date if it is plausible, otherwise null. */
export function plausibleOrNull(date: Date | null | undefined, now = Date.now()): Date | null {
  return isPlausibleCaptureTime(date, now) ? date : null;
}

/**
 * Phones and apps name files after when they were made:
 *   IMG_20230514_183211.jpg, PXL_20230514_183211123.jpg, VID_20230514_183211.mp4,
 *   Screenshot_20230514-183211_Chrome.png, IMG-20230514-WA0007.jpg,
 *   signal-2023-05-14-183211.jpg, 2023-05-14 18.32.11.jpg, 20230514_183211.heic.
 *
 * A date of eight digits (optionally with dashes, underscores or dots
 * between its parts), then optionally a time of six; or a moment in
 * milliseconds, as some apps write. Like an EXIF time with no offset, it
 * is the clock on the wall, kept as UTC. Read only if the date is real and
 * plausible; anything else, including a run of digits that merely looks like
 * one, gives null.
 */
const NAMED_DATE =
  /(?:^|[^0-9])((?:19|20)\d{2})([-_.]?)(0[1-9]|1[0-2])\2(0[1-9]|[12]\d|3[01])(?:[-_ T.]{0,3}([01]\d|2[0-3])[-_.:]?([0-5]\d)[-_.:]?([0-5]\d))?/;
/** Some apps name files with the moment in milliseconds: 1684078331123.jpg. */
const NAMED_EPOCH_MS = /(?:^|[^0-9])(1[3-9]\d{11})(?:[^0-9]|$)/;

export function dateFromFilename(filename: string, now = Date.now()): Date | null {
  const match = NAMED_DATE.exec(filename);
  if (!match) {
    const epoch = NAMED_EPOCH_MS.exec(filename);
    return epoch ? plausibleOrNull(new Date(Number(epoch[1])), now) : null;
  }
  const [, year, , month, day, hour, minute, second] = match;
  const y = Number(year);
  const m = Number(month) - 1;
  const d = Number(day);
  const date = new Date(Date.UTC(y, m, d, Number(hour ?? 12), Number(minute ?? 0), Number(second ?? 0)));
  // 31 February rolls into March: not a date.
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m || date.getUTCDate() !== d) return null;
  return plausibleOrNull(date, now);
}
