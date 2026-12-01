/**
 * A photo widget's own settings, chosen on its setup screen: whether the name
 * and date show across the bottom, and how long each photo of a person or
 * group stays up. Kept apart from the storage in sources.ts so it can be
 * tested without the phone.
 */

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

/** A rotation is refreshed by the app; the widget moves to its next photo this often on its own. */
export const ROTATE_EVERY_MS = 30 * MINUTE;
/** Photos in a rotation. */
export const ROTATION_SIZE = 6;
/**
 * Photos in a rotation that flips every few seconds: more of them, so it does
 * not loop every half minute. Drawn at widget size, a dozen fit the memory a
 * widget is allowed.
 */
export const FLIP_ROTATION_SIZE = 12;
/** New photos are picked for a rotation at most this often. */
const ROTATION_MIN_SLOT_MS = 4 * HOUR;

/**
 * How often a photo widget can move on.
 *
 * Android redraws a widget on its own at most every half hour, so the
 * choices under that (`flips`) are drawn differently: as a flipper the home
 * screen runs itself, which needs a build that has it (canFlipWidgetPhotos).
 */
export const ROTATE_CHOICES: { ms: number; label: string; flips?: boolean }[] = [
  { ms: 5 * SECOND, label: '5 sec', flips: true },
  { ms: 10 * SECOND, label: '10 sec', flips: true },
  { ms: 15 * SECOND, label: '15 sec', flips: true },
  { ms: 30 * SECOND, label: '30 sec', flips: true },
  { ms: MINUTE, label: '1 min', flips: true },
  { ms: 30 * MINUTE, label: '30 min' },
  { ms: HOUR, label: '1 hour' },
  { ms: 3 * HOUR, label: '3 hours' },
  { ms: 6 * HOUR, label: '6 hours' },
  { ms: 12 * HOUR, label: '12 hours' },
  { ms: 24 * HOUR, label: '1 day' },
];

/** Per widget, set on its setup screen. */
export interface WidgetOptions {
  /** The name and date across the bottom of the photo. */
  showCaption: boolean;
  /** How long each photo of a person or group stays up. */
  rotateEveryMs: number;
}

export const DEFAULT_WIDGET_OPTIONS: WidgetOptions = { showCaption: true, rotateEveryMs: ROTATE_EVERY_MS };

/**
 * How long a rotation's photos last before new ones are picked: long enough
 * for every photo to get its turn. Picking afresh every four hours regardless
 * would make "change every day" change every four hours instead.
 */
export function rotationSlotMs(rotateEveryMs: number): number {
  return Math.max(ROTATION_MIN_SLOT_MS, rotateEveryMs * ROTATION_SIZE);
}

/** Whether this interval is drawn as a flipper rather than redrawn by Android. */
export function flips(rotateEveryMs: number): boolean {
  return rotateEveryMs < ROTATE_EVERY_MS;
}

/** A widget's options, with defaults for anything unset (widgets added before options existed). */
export function optionsFor(widgetId: number, all: Record<string, Partial<WidgetOptions>>): WidgetOptions {
  const stored = all[String(widgetId)] ?? {};
  const every = stored.rotateEveryMs;
  return {
    showCaption: stored.showCaption ?? DEFAULT_WIDGET_OPTIONS.showCaption,
    rotateEveryMs: ROTATE_CHOICES.some((choice) => choice.ms === every)
      ? (every as number)
      : DEFAULT_WIDGET_OPTIONS.rotateEveryMs,
  };
}
