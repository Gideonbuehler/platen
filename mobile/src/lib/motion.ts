import { Easing } from 'react-native-reanimated';

/**
 * One feel for every animation in the app: unhurried, moving only a little,
 * and settling without bouncing. Use these rather than numbers of your own.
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
