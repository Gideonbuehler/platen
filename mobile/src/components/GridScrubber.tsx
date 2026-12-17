import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Reanimated, {
  runOnJS,
  scrollTo,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
  type AnimatedRef,
  type SharedValue,
} from 'react-native-reanimated';
import { duration, easeOut } from '../lib/motion';
import { handleOffset, isCoasting, scrollForTouch } from '../lib/scrubber';
import { useSession } from '../lib/session';
import { fontSize, radius, spacing } from '../lib/theme';

/**
 * A fast-scroll handle on the right edge of a photo grid.
 *
 * It appears while the grid scrolls and fades out a moment after it stops.
 * Dragging it jumps the grid to the same fraction of its length and shows the
 * date under the handle, the way the Photos apps do.
 *
 * Everything under the finger runs on the UI thread: the handle and the
 * grid's scroll position follow the drag even while the app is busy laying
 * out the photos it has jumped to, which is what made it lag before. Only the
 * date in the bubble comes from React, a few times a second.
 */

const HANDLE_HEIGHT = 40;
/** Thin at rest, like the system's own scrollbar; a little wider while held. */
const HANDLE_WIDTH = 4;
const HANDLE_WIDTH_HELD = 7;
const HIDE_AFTER_MS = 1500;
const EDGE = 4;
/** How often the date bubble is updated while dragging. */
const LABEL_EVERY_MS = 70;
/** How often the date pill at the top follows an ordinary scroll. */
const PILL_EVERY_MS = 90;

export function GridScrubber({
  bottomInset = 0,
  scrollY,
  maxOffset,
  labelAt,
  listRef,
  onScrub,
  commitScroll,
}: {
  /** The grid's scroll position. */
  scrollY: SharedValue<number>;
  /** How far the grid can scroll: content height minus viewport height. */
  maxOffset: number;
  /** The date shown in the bubble for a scroll position. */
  labelAt: (offset: number) => string;
  /** The grid's list, scrolled directly from the UI thread. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  listRef: AnimatedRef<any>;
  /** Keeps the track above a floating tab bar. */
  bottomInset?: number;
  /**
   * Where a drag is now, a few times a second, and once more when the finger
   * lifts (`settled`): the grid fetches the photos there ahead of drawing them.
   */
  onScrub?: (offset: number, settled: boolean) => void;
  /**
   * Scrolls the grid through its own list rather than from the UI thread,
   * which also stops a fling still under way. Without it, a fling the grid
   * was still coasting on when the handle was grabbed carried on underneath
   * the drag and pulled the grid back to where it was when the finger lifted.
   */
  commitScroll?: (offset: number) => void;
}) {
  const { palette } = useSession();
  const styles = useMemo(() => makeStyles(palette), [palette]);

  const max = useSharedValue(maxOffset);
  useEffect(() => {
    max.value = maxOffset;
  }, [maxOffset, max]);

  const trackHeight = useSharedValue(0);
  const dragging = useSharedValue(0);
  const dragOffset = useSharedValue(0);
  const shown = useSharedValue(0);
  const lastLabel = useSharedValue(0);

  // Touchable only while shown, so the hidden strip never eats taps meant for
  // the right-hand column of photos.
  const [interactive, setInteractive] = useState(false);
  const touchable = useSharedValue(0);
  const [label, setLabel] = useState('');
  const updateLabel = useCallback(
    (offset: number) => {
      setLabel(labelAt(offset));
      onScrub?.(offset, false);
    },
    [labelAt, onScrub],
  );
  const settle = useCallback(
    (offset: number) => {
      // Where the finger let go, for good: a fling still running would take it back.
      commitScroll?.(offset);
      onScrub?.(offset, true);
    },
    [onScrub, commitScroll],
  );
  // Grabbed while the grid was still coasting: stop the coast, at wherever the
  // handle has got to by now (the offset is read as this runs, not as it was asked for).
  const stopCoasting = useCallback(() => commitScroll?.(dragOffset.value), [commitScroll, dragOffset]);
  // When the grid last moved by itself: a finger, or a fling coasting on.
  const lastListMove = useSharedValue(0);

  // The date at the top of the grid, in a pill while it scrolls.
  const [pill, setPill] = useState('');
  const lastPill = useSharedValue(0);
  const updatePill = useCallback((offset: number) => setPill(labelAt(offset)), [labelAt]);

  // Show while the grid scrolls; fade out a moment after it stops.
  useAnimatedReaction(
    () => scrollY.value,
    (now, before) => {
      if (before === null || now === before || dragging.value) return;
      lastListMove.value = Date.now();
      if (!touchable.value) {
        touchable.value = 1;
        runOnJS(setInteractive)(true);
      }
      const at = Date.now();
      if (at - lastPill.value > PILL_EVERY_MS) {
        lastPill.value = at;
        runOnJS(updatePill)(now);
      }
      shown.value = withTiming(1, { duration: 120 }, (finished) => {
        // Settled: the pill shows exactly where it stopped, not the last
        // date it happened to be told.
        // A show cut short by the next scroll frame's show schedules nothing:
        // hiding then would cancel that newer show, and the handle flickers.
        if (!finished) return;
        runOnJS(updatePill)(scrollY.value);
        shown.value = withDelay(
          HIDE_AFTER_MS,
          withTiming(0, { duration: duration.base, easing: easeOut }, (finished) => {
            if (finished && !dragging.value) {
              touchable.value = 0;
              runOnJS(setInteractive)(false);
            }
          }),
        );
      });
    },
  );

  const pan = useMemo(() => {
    const scrub = (y: number) => {
      'worklet';
      const offset = scrollForTouch(y, trackHeight.value, HANDLE_HEIGHT, max.value);
      dragOffset.value = offset;
      scrollTo(listRef, 0, offset, false);
      const now = Date.now();
      if (now - lastLabel.value > LABEL_EVERY_MS) {
        lastLabel.value = now;
        runOnJS(updateLabel)(offset);
      }
    };
    return (
      Gesture.Pan()
        // Start on touch, not after a few points of movement: grabbing the
        // handle should not scroll the grid underneath first.
        .minDistance(0)
        .onBegin((event) => {
          const coasting = isCoasting(lastListMove.value, Date.now());
          dragging.value = 1;
          shown.value = withTiming(1, { duration: 120 });
          lastLabel.value = 0;
          scrub(event.y);
          // Scrolling from here does not stop a fling (React Native's own
          // scroll does), and a fling keeps setting the grid's position
          // every frame, undoing each step of the drag.
          if (coasting) runOnJS(stopCoasting)();
        })
        .onUpdate((event) => scrub(event.y))
        .onFinalize(() => {
          dragging.value = 0;
          runOnJS(settle)(dragOffset.value);
          runOnJS(setLabel)('');
          shown.value = withDelay(
            HIDE_AFTER_MS,
            withTiming(0, { duration: duration.base, easing: easeOut }, (finished) => {
              if (finished && !dragging.value) {
                touchable.value = 0;
                runOnJS(setInteractive)(false);
              }
            }),
          );
        })
    );
  }, [dragOffset, dragging, lastLabel, lastListMove, listRef, max, shown, touchable, trackHeight, updateLabel, settle, stopCoasting]);

  const trackStyle = useAnimatedStyle(() => ({ opacity: shown.value }));
  // Every shared value is read right here, not in a helper: that is how
  // Reanimated knows to redraw these styles as the grid scrolls.
  // Moved by a transform, not `top`: this runs on every scroll frame, and a
  // layout prop would cost a layout pass each time on the old architecture.
  const handleStyle = useAnimatedStyle(() => {
    const held = dragging.value === 1;
    return {
      transform: [
        { translateY: handleOffset(trackHeight.value, HANDLE_HEIGHT, held ? dragOffset.value : scrollY.value, max.value) },
      ],
      width: withTiming(held ? HANDLE_WIDTH_HELD : HANDLE_WIDTH, { duration: duration.quick }),
      backgroundColor: held ? palette.accent : palette.textSecondary,
      opacity: held ? 1 : 0.7,
    };
  });
  const bubbleStyle = useAnimatedStyle(() => {
    const held = dragging.value === 1;
    const top = handleOffset(trackHeight.value, HANDLE_HEIGHT, held ? dragOffset.value : scrollY.value, max.value);
    return { transform: [{ translateY: Math.max(0, top + HANDLE_HEIGHT / 2 - 18) }], opacity: dragging.value };
  });

  // Hidden while the handle is held: the bubble beside it names the date then.
  const pillStyle = useAnimatedStyle(() => ({ opacity: shown.value * (1 - dragging.value) }));

  return (
    <>
      {pill.length > 0 && (
        <Reanimated.View style={[styles.pillWrap, pillStyle]} pointerEvents="none">
          <View style={styles.pill}>
            <Text style={styles.pillText} numberOfLines={1}>
              {pill}
            </Text>
          </View>
        </Reanimated.View>
      )}
      <Reanimated.View
        style={[styles.track, { bottom: spacing.sm + bottomInset }, trackStyle]}
        onLayout={(event) => {
          trackHeight.value = event.nativeEvent.layout.height;
        }}
        pointerEvents="box-none"
      >
        {label.length > 0 && (
          <Reanimated.View style={[styles.bubble, bubbleStyle]} pointerEvents="none">
            <Text style={styles.bubbleText} numberOfLines={1}>
              {label}
            </Text>
          </Reanimated.View>
        )}

        <GestureDetector gesture={pan}>
          {/* The whole strip is the touch target, so the handle need not be hit exactly. */}
          <View style={styles.hitArea} collapsable={false} pointerEvents={interactive ? 'auto' : 'none'}>
            <Reanimated.View
              style={[styles.handle, handleStyle]}
              accessibilityRole="adjustable"
              accessibilityLabel="Scroll through photos by date"
            />
          </View>
        </GestureDetector>
      </Reanimated.View>
    </>
  );
}

const makeStyles = (p: ReturnType<typeof useSession>['palette']) =>
  StyleSheet.create({
    track: {
      position: 'absolute',
      top: spacing.sm,
      bottom: spacing.sm,
      right: 0,
      width: 120,
    },
    hitArea: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      right: 0,
      width: 36,
    },
    handle: {
      position: 'absolute',
      top: 0,
      right: EDGE,
      height: HANDLE_HEIGHT,
      borderRadius: radius.full,
    },
    bubble: {
      position: 'absolute',
      top: 0,
      right: 28,
      maxWidth: 200,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      borderRadius: radius.md,
      backgroundColor: p.surfaceOverlay,
      borderWidth: 1,
      borderColor: p.borderDefault,
    },
    bubbleText: { fontSize: fontSize.sm, fontWeight: '600', color: p.textPrimary },
    pillWrap: { position: 'absolute', top: spacing.sm, left: 0, right: 0, alignItems: 'center' },
    pill: {
      paddingHorizontal: spacing.md,
      paddingVertical: 6,
      borderRadius: radius.full,
      backgroundColor: p.surfaceOverlay,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: p.borderDefault,
    },
    pillText: { fontSize: fontSize.sm, fontWeight: '600', color: p.textPrimary },
  });
