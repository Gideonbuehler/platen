import { Easing } from 'react-native-reanimated';

/**
 * One feel for every animation in the app: fluid, with a slight bounce where
 * something moves or grows, and none where it only fades. Use these rather
 * than numbers of your own.
 */
export const duration = {
  /** Presses and small fades. */
  quick: 180,
  /** Dialogs, bars, selecting. */
  base: 280,
  /** Sheets. */
  slow: 360,
} as const;

/** Arriving: quick to start, gentle to stop. */
export const easeOut = Easing.bezier(0.2, 0, 0, 1);
/** Leaving: gentle to start, then gone. */
export const easeIn = Easing.bezier(0.3, 0, 0.8, 0.15);
/** Moving from one place to another. */
export const easeInOut = Easing.bezier(0.4, 0, 0.2, 1);
/**
 * Springing into place: past it by a little, then back. A curve rather than
 * a physical spring, so it always ends when it says. For moves and sizes; an
 * opacity has nowhere past 1 to go.
 */
export const easeSpring = Easing.bezier(0.3, 1.32, 0.45, 1);
/** The same for something as big as the screen, where a little is plenty. */
export const easeSpringSoft = Easing.bezier(0.26, 1.12, 0.4, 1);

export const springy = { duration: 520, easing: easeSpring } as const;
export const springySoft = { duration: 480, easing: easeSpringSoft } as const;
