import { useCallback, useEffect, useMemo, useRef } from 'react';
import { Gesture } from 'react-native-gesture-handler';

/** How long a finger rests before it counts as a hold. A tap longer than this is not a tap. */
export const HOLD_MS = 300;
/** How far a finger may wander before a hold starts: further is a swipe beginning. */
const START_SLOP = 10;
/** And once held, before it ends: a resting finger drifts, but a swipe goes further. */
const HELD_SLOP = 20;

/**
 * Press and hold, reported as it starts and ends.
 *
 * Built on a gesture that never activates, which is the point: an active
 * gesture takes the touch from everything else, so a long press would hold
 * the pager still and keep a swipe down from closing the viewer. This one
 * only watches the finger. Resting it for HOLD_MS starts a hold; lifting it,
 * moving it away (a swipe beginning), a second finger (a pinch) or the pager
 * taking the touch ends one.
 *
 * Off, and never in the way, while `onHold` is not given.
 */
export function useHoldGesture(onHold: ((holding: boolean) => void) | undefined) {
  const onHoldRef = useRef(onHold);
  onHoldRef.current = onHold;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holding = useRef(false);
  const from = useRef({ x: 0, y: 0 });
  const enabled = !!onHold;

  const stop = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (holding.current) {
      holding.current = false;
      onHoldRef.current?.(false);
    }
  }, []);

  // Turned off mid-hold (paged away), or gone: the hold ends with it.
  useEffect(() => {
    if (!enabled) stop();
  }, [enabled, stop]);
  useEffect(() => stop, [stop]);

  return useMemo(
    () =>
      Gesture.Manual()
        .enabled(enabled)
        .runOnJS(true)
        .onTouchesDown((event, manager) => {
          stop();
          const touch = event.changedTouches[0];
          if (event.numberOfTouches !== 1 || !touch) {
            manager.fail();
            return;
          }
          from.current = { x: touch.absoluteX, y: touch.absoluteY };
          timer.current = setTimeout(() => {
            timer.current = null;
            holding.current = true;
            onHoldRef.current?.(true);
          }, HOLD_MS);
        })
        .onTouchesMove((event, manager) => {
          const touch = event.allTouches[0];
          if (!touch) return;
          const moved = Math.hypot(touch.absoluteX - from.current.x, touch.absoluteY - from.current.y);
          if (moved > (holding.current ? HELD_SLOP : START_SLOP)) {
            stop();
            manager.fail();
          }
        })
        .onTouchesUp((_event, manager) => {
          stop();
          manager.fail();
        })
        .onTouchesCancelled((_event, manager) => {
          stop();
          manager.fail();
        })
        .onFinalize(() => stop()),
    [enabled, stop],
  );
}
