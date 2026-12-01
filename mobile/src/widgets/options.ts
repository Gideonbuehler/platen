/**
 * A photo widget's own settings, chosen on its setup screen: whether the name
 * and date show across the bottom, and how long each photo of a person or
 * group stays up. Kept apart from the storage in sources.ts so it can be
 * tested without the phone.
 */

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

/** A rotation is refreshed by the app; the widget moves to its next photo this often on its own. */
export const ROTATE_EVERY_MS = 30 * MINUTE;
/** Photos in a rotation. */
export const ROTATION_SIZE = 6;
/** New photos are picked for a rotation at most this often. */
const ROTATION_MIN_SLOT_MS = 4 * HOUR;

/**
 * How often a photo widget can move on. Nothing shorter than half an hour:
 * Android redraws a widget on its own at most that often, so a shorter
 * setting would promise something the phone does not do.
 */
export const ROTATE_CHOICES: { ms: number; label: string }[] = [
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

/** A widget's options, with defaults for anything unset (widgets added before options existed). */
export function optionsFor(widgetId: number, all: Record<string, Partial<WidgetOptions>>): WidgetOptions {
  const stored = all[String(widgetId)] ?? {};
  const every = stored.rotateEveryMs;
  return {
    showCaption: stored.showCaption ?? DEFAULT_WIDGET_OPTIONS.showCaption,
    rotateEveryMs: typeof every === 'number' && every >= ROTATE_EVERY_MS ? every : DEFAULT_WIDGET_OPTIONS.rotateEveryMs,
  };
}
